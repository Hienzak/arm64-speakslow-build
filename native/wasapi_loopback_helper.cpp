// Native Windows 11 ARM64 (0xAA64) WASAPI Process & System Loopback Audio Helper
// Uses official Windows Core Audio APIs (ActivateAudioInterfaceAsync + VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK)
// to capture 16kHz 16-bit Mono PCM from either:
//   1. A specific application process tree (--capture --mode app --pid <rootPid>)
//   2. Full system playback audio excluding SpeakSlow itself (--capture --mode system [--exclude-pid <pid>])
// And lists active/selectable audio applications (--list-apps [--exclude-pid <pid>]).

#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <tlhelp32.h>
#include <wrl/client.h>
#include <wrl/implements.h>

#include <fcntl.h>
#include <io.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <algorithm>
#include <map>
#include <set>
#include <string>
#include <vector>

#pragma comment(lib, "mmdevapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "user32.lib")

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::Make;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;
using Microsoft::WRL::ClassicCom;

namespace {

constexpr DWORD kTargetSampleRate = 16000;
constexpr WORD kTargetChannels = 1;
constexpr WORD kTargetBitsPerSample = 16;
constexpr size_t kSilenceChunkSamples = 1600; // 100ms @ 16kHz

#ifndef AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
#define AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM 0x80000000
#endif
#ifndef AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY
#define AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY 0x08000000
#endif

std::string WideToUtf8(const std::wstring& wstr) {
    if (wstr.empty()) return std::string();
    int needed = WideCharToMultiByte(CP_UTF8, 0, wstr.data(), static_cast<int>(wstr.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return std::string();
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wstr.data(), static_cast<int>(wstr.size()), &out[0], needed, nullptr, nullptr);
    return out;
}

std::wstring ToLowerWide(const std::wstring& s) {
    std::wstring out = s;
    for (wchar_t& ch : out) {
        if (ch >= L'A' && ch <= L'Z') ch = static_cast<wchar_t>(ch - L'A' + L'a');
    }
    return out;
}

std::string JsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '\"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
                break;
        }
    }
    return out;
}

struct ProcNode {
    DWORD pid = 0;
    DWORD parentPid = 0;
    std::wstring exeName;
    std::wstring exeLower;
};

std::map<DWORD, ProcNode> SnapshotProcesses() {
    std::map<DWORD, ProcNode> procs;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return procs;

    PROCESSENTRY32W pe = {};
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            ProcNode node;
            node.pid = pe.th32ProcessID;
            node.parentPid = pe.th32ParentProcessID;
            node.exeName = pe.szExeFile;
            node.exeLower = ToLowerWide(node.exeName);
            procs[node.pid] = node;
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return procs;
}

// Walk up same-executable parent processes so multi-process apps (Chrome, Edge, Discord, Teams, Spotify)
// collapse to their root browser/app PID, allowing PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE
// to capture all child audio utility processes without climbing into explorer.exe.
DWORD ResolveRootAppPid(DWORD pid, const std::map<DWORD, ProcNode>& procs) {
    auto it = procs.find(pid);
    if (it == procs.end()) return pid;
    const std::wstring targetExe = it->second.exeLower;
    DWORD cur = pid;
    std::set<DWORD> visited;
    visited.insert(cur);

    while (true) {
        auto curIt = procs.find(cur);
        if (curIt == procs.end()) break;
        DWORD parent = curIt->second.parentPid;
        if (parent == 0 || visited.count(parent)) break;
        auto parentIt = procs.find(parent);
        if (parentIt == procs.end()) break;
        if (parentIt->second.exeLower != targetExe) break;
        visited.insert(parent);
        cur = parent;
    }
    return cur;
}

bool IsIgnoredSystemExe(const std::wstring& exeLower) {
    static const wchar_t* kIgnored[] = {
        L"speakslow.exe",
        L"sherpa_server.exe",
        L"wasapi_loopback_helper.exe",
        L"explorer.exe",
        L"shellexperiencehost.exe",
        L"startmenuexperiencehost.exe",
        L"searchhost.exe",
        L"textinputhost.exe",
        L"applicationframehost.exe",
        L"systemsettings.exe",
        L"taskmgr.exe",
        L"svchost.exe",
        L"audiodg.exe",
        L"dwm.exe",
        L"csrss.exe"
    };
    for (const wchar_t* item : kIgnored) {
        if (exeLower == item) return true;
    }
    return false;
}

std::wstring PrettyAppNameFromExe(const std::wstring& exeName) {
    std::wstring lower = ToLowerWide(exeName);
    if (lower == L"chrome.exe") return L"Google Chrome";
    if (lower == L"msedge.exe") return L"Microsoft Edge";
    if (lower == L"firefox.exe") return L"Mozilla Firefox";
    if (lower == L"brave.exe") return L"Brave";
    if (lower == L"arc.exe") return L"Arc";
    if (lower == L"spotify.exe") return L"Spotify";
    if (lower == L"discord.exe") return L"Discord";
    if (lower == L"teams.exe" || lower == L"ms-teams.exe") return L"Microsoft Teams";
    if (lower == L"zoom.exe") return L"Zoom";
    if (lower == L"line.exe") return L"LINE";
    if (lower == L"vlc.exe") return L"VLC Media Player";
    if (lower == L"potplayermini64.exe" || lower == L"potplayermini.exe" || lower == L"potplayer.exe") return L"PotPlayer";
    if (lower == L"mpv.exe") return L"mpv";
    if (lower == L"obs64.exe" || lower == L"obs.exe") return L"OBS Studio";
    if (lower == L"wmplayer.exe" || lower == L"microsoft.media.player.exe") return L"Windows Media Player";

    size_t dot = exeName.find_last_of(L'.');
    std::wstring stem = (dot != std::wstring::npos) ? exeName.substr(0, dot) : exeName;
    if (!stem.empty() && stem[0] >= L'a' && stem[0] <= L'z') {
        stem[0] = static_cast<wchar_t>(stem[0] - L'a' + L'A');
    }
    return stem;
}

struct AppCandidate {
    DWORD rootPid = 0;
    std::wstring exeName;
    std::wstring appName;
    std::wstring windowTitle;
    bool isPlaying = false;
    bool hasAudioSession = false;
};

struct EnumWinCtx {
    const std::map<DWORD, ProcNode>* procs = nullptr;
    std::map<DWORD, std::wstring>* titlesByRootPid = nullptr;
};

BOOL CALLBACK EnumWindowsProc(HWND hwnd, LPARAM lParam) {
    if (!IsWindowVisible(hwnd)) return TRUE;
    LONG_PTR exStyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if ((exStyle & WS_EX_TOOLWINDOW) && !(exStyle & WS_EX_APPWINDOW)) return TRUE;
    if (GetWindow(hwnd, GW_OWNER) != nullptr && !(exStyle & WS_EX_APPWINDOW)) return TRUE;

    int len = GetWindowTextLengthW(hwnd);
    if (len <= 0) return TRUE;
    std::wstring title(static_cast<size_t>(len) + 1, L'\0');
    int copied = GetWindowTextW(hwnd, &title[0], len + 1);
    if (copied <= 0) return TRUE;
    title.resize(static_cast<size_t>(copied));

    DWORD winPid = 0;
    GetWindowThreadProcessId(hwnd, &winPid);
    if (winPid == 0) return TRUE;

    auto* ctx = reinterpret_cast<EnumWinCtx*>(lParam);
    DWORD rootPid = ResolveRootAppPid(winPid, *ctx->procs);
    auto existing = ctx->titlesByRootPid->find(rootPid);
    if (existing == ctx->titlesByRootPid->end() || existing->second.empty()) {
        (*ctx->titlesByRootPid)[rootPid] = title;
    }
    return TRUE;
}

int RunListApps(DWORD excludePid) {
    const auto procs = SnapshotProcesses();
    const DWORD selfRoot = ResolveRootAppPid(GetCurrentProcessId(), procs);
    const DWORD excludedRoot = excludePid ? ResolveRootAppPid(excludePid, procs) : 0;

    std::map<DWORD, std::wstring> titlesByRootPid;
    EnumWinCtx winCtx{&procs, &titlesByRootPid};
    EnumWindows(EnumWindowsProc, reinterpret_cast<LPARAM>(&winCtx));

    std::map<DWORD, AppCandidate> apps;

    // 1. Query WASAPI active/registered audio sessions on BOTH eMultimedia and eCommunications
    //    render endpoints so VoIP apps (Discord, Teams, Zoom) routed to Communications devices
    //    are accurately detected as active/playing.
    ComPtr<IMMDeviceEnumerator> enumerator;
    HRESULT hr = CoCreateInstance(
        __uuidof(MMDeviceEnumerator),
        nullptr,
        CLSCTX_ALL,
        IID_PPV_ARGS(&enumerator)
    );
    if (SUCCEEDED(hr) && enumerator) {
        const ERole roles[] = { eMultimedia, eCommunications };
        std::set<std::wstring> scannedDeviceIds;
        for (ERole role : roles) {
            ComPtr<IMMDevice> device;
            if (FAILED(enumerator->GetDefaultAudioEndpoint(eRender, role, &device)) || !device) {
                continue;
            }
            LPWSTR rawDevId = nullptr;
            if (SUCCEEDED(device->GetId(&rawDevId)) && rawDevId) {
                std::wstring devId(rawDevId);
                CoTaskMemFree(rawDevId);
                if (!scannedDeviceIds.insert(devId).second) {
                    continue; // Same physical endpoint already scanned
                }
            }
            ComPtr<IAudioSessionManager2> mgr2;
            if (SUCCEEDED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, &mgr2)) && mgr2) {
                ComPtr<IAudioSessionEnumerator> sessionEnum;
                if (SUCCEEDED(mgr2->GetSessionEnumerator(&sessionEnum)) && sessionEnum) {
                    int count = 0;
                    sessionEnum->GetCount(&count);
                    for (int i = 0; i < count; ++i) {
                        ComPtr<IAudioSessionControl> ctrl;
                        if (FAILED(sessionEnum->GetSession(i, &ctrl)) || !ctrl) continue;
                        ComPtr<IAudioSessionControl2> ctrl2;
                        if (FAILED(ctrl.As(&ctrl2)) || !ctrl2) continue;
                        if (ctrl2->IsSystemSoundsSession() == S_OK) continue;

                        DWORD sessionPid = 0;
                        if (FAILED(ctrl2->GetProcessId(&sessionPid)) || sessionPid == 0) continue;

                        DWORD rootPid = ResolveRootAppPid(sessionPid, procs);
                        if (rootPid == selfRoot || (excludedRoot && rootPid == excludedRoot)) continue;

                        auto procIt = procs.find(rootPid);
                        if (procIt == procs.end()) continue;
                        if (IsIgnoredSystemExe(procIt->second.exeLower)) continue;

                        AudioSessionState state = AudioSessionStateInactive;
                        ctrl->GetState(&state);
                        if (state == AudioSessionStateExpired) continue;

                        auto& cand = apps[rootPid];
                        cand.rootPid = rootPid;
                        cand.exeName = procIt->second.exeName;
                        cand.appName = PrettyAppNameFromExe(cand.exeName);
                        cand.hasAudioSession = true;
                        if (state == AudioSessionStateActive) {
                            cand.isPlaying = true;
                        }
                        auto titleIt = titlesByRootPid.find(rootPid);
                        if (titleIt != titlesByRootPid.end()) {
                            cand.windowTitle = titleIt->second;
                        }
                    }
                }
            }
        }
    }

    // 2. Merge visible top-level windows so users can pre-select an app before hitting Play
    for (const auto& kv : titlesByRootPid) {
        DWORD rootPid = kv.first;
        if (rootPid == selfRoot || (excludedRoot && rootPid == excludedRoot)) continue;
        auto procIt = procs.find(rootPid);
        if (procIt == procs.end()) continue;
        if (IsIgnoredSystemExe(procIt->second.exeLower)) continue;

        auto& cand = apps[rootPid];
        if (cand.rootPid == 0) {
            cand.rootPid = rootPid;
            cand.exeName = procIt->second.exeName;
            cand.appName = PrettyAppNameFromExe(cand.exeName);
            cand.windowTitle = kv.second;
        } else if (cand.windowTitle.empty()) {
            cand.windowTitle = kv.second;
        }
    }

    std::vector<AppCandidate> sorted;
    sorted.reserve(apps.size());
    for (const auto& kv : apps) {
        sorted.push_back(kv.second);
    }

    std::sort(sorted.begin(), sorted.end(), [](const AppCandidate& a, const AppCandidate& b) {
        if (a.isPlaying != b.isPlaying) return a.isPlaying > b.isPlaying;
        if (a.hasAudioSession != b.hasAudioSession) return a.hasAudioSession > b.hasAudioSession;
        return ToLowerWide(a.appName) < ToLowerWide(b.appName);
    });

    std::string json = "{\"success\":true,\"apps\":[";
    for (size_t i = 0; i < sorted.size(); ++i) {
        if (i > 0) json += ",";
        const auto& app = sorted[i];
        json += "{";
        json += "\"pid\":" + std::to_string(app.rootPid) + ",";
        json += "\"exe\":\"" + JsonEscape(WideToUtf8(app.exeName)) + "\",";
        json += "\"name\":\"" + JsonEscape(WideToUtf8(app.appName)) + "\",";
        json += "\"windowTitle\":\"" + JsonEscape(WideToUtf8(app.windowTitle)) + "\",";
        json += "\"isPlaying\":" + std::string(app.isPlaying ? "true" : "false") + ",";
        json += "\"hasAudioSession\":" + std::string(app.hasAudioSession ? "true" : "false");
        json += "}";
    }
    json += "]}\n";

    fwrite(json.data(), 1, json.size(), stdout);
    fflush(stdout);
    return 0;
}

// Agile COM completion handler required by ActivateAudioInterfaceAsync
class ProcessLoopbackActivationHandler
    : public RuntimeClass<RuntimeClassFlags<ClassicCom>, FtmBase, IActivateAudioInterfaceCompletionHandler> {
public:
    ProcessLoopbackActivationHandler() {
        m_event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    }
    ~ProcessLoopbackActivationHandler() override {
        if (m_event) CloseHandle(m_event);
    }

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        HRESULT hrActivateResult = E_FAIL;
        ComPtr<IUnknown> punkAudioInterface;
        HRESULT hr = operation->GetActivateResult(&hrActivateResult, &punkAudioInterface);
        if (SUCCEEDED(hr) && SUCCEEDED(hrActivateResult) && punkAudioInterface) {
            hr = punkAudioInterface.As(&m_audioClient);
            m_hrResult = hr;
        } else {
            m_hrResult = FAILED(hrActivateResult) ? hrActivateResult : hr;
        }
        if (m_event) SetEvent(m_event);
        return S_OK;
    }

    HRESULT WaitAndGetClient(DWORD timeoutMs, ComPtr<IAudioClient>& outClient) {
        if (!m_event) return E_FAIL;
        DWORD waitRes = WaitForSingleObject(m_event, timeoutMs);
        if (waitRes != WAIT_OBJECT_0) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        if (SUCCEEDED(m_hrResult) && m_audioClient) {
            outClient = m_audioClient;
        }
        return m_hrResult;
    }

private:
    HANDLE m_event = nullptr;
    HRESULT m_hrResult = E_FAIL;
    ComPtr<IAudioClient> m_audioClient;
};

HRESULT ActivateProcessLoopbackClient(
    DWORD targetPid,
    PROCESS_LOOPBACK_MODE loopbackMode,
    ComPtr<IAudioClient>& outClient
) {
    AUDIOCLIENT_ACTIVATION_PARAMS params = {};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = targetPid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = loopbackMode;

    PROPVARIANT activateParams = {};
    PropVariantInit(&activateParams);
    activateParams.vt = VT_BLOB;
    activateParams.blob.cbSize = sizeof(params);
    activateParams.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

    auto handler = Make<ProcessLoopbackActivationHandler>();
    if (!handler) return E_OUTOFMEMORY;

    ComPtr<IActivateAudioInterfaceAsyncOperation> asyncOp;
    HRESULT hr = ActivateAudioInterfaceAsync(
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        __uuidof(IAudioClient),
        &activateParams,
        handler.Get(),
        &asyncOp
    );
    if (FAILED(hr)) return hr;
    return handler->WaitAndGetClient(5000, outClient);
}

HRESULT ActivateDefaultEndpointClient(ComPtr<IAudioClient>& outClient) {
    ComPtr<IMMDeviceEnumerator> enumerator;
    HRESULT hr = CoCreateInstance(
        __uuidof(MMDeviceEnumerator),
        nullptr,
        CLSCTX_ALL,
        IID_PPV_ARGS(&enumerator)
    );
    if (FAILED(hr) || !enumerator) return FAILED(hr) ? hr : E_FAIL;

    ComPtr<IMMDevice> device;
    hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
    if (FAILED(hr) || !device) return FAILED(hr) ? hr : E_FAIL;

    return device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, &outClient);
}

volatile bool g_shouldStop = false;

DWORD WINAPI StdinWatchThread(LPVOID) {
    char buf[16];
    while (fgets(buf, sizeof(buf), stdin) != nullptr) {
        if (strncmp(buf, "stop", 4) == 0 || strncmp(buf, "quit", 4) == 0) {
            g_shouldStop = true;
            break;
        }
    }
    // Also stop if parent process closed our stdin pipe
    g_shouldStop = true;
    return 0;
}

int RunCapture(const std::string& mode, DWORD targetPid, DWORD excludePid) {
    _setmode(_fileno(stdout), _O_BINARY);

    const auto procs = SnapshotProcesses();
    ComPtr<IAudioClient> audioClient;
    HRESULT hr = E_FAIL;

    if (mode == "app") {
        if (targetPid == 0) {
            fprintf(stderr, "Missing --pid for --mode app\n");
            return 2;
        }
        DWORD rootPid = ResolveRootAppPid(targetPid, procs);
        hr = ActivateProcessLoopbackClient(
            rootPid,
            PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            audioClient
        );
        if (FAILED(hr)) {
            fprintf(stderr, "ActivateProcessLoopbackClient(INCLUDE pid=%lu) failed: 0x%08lx\n",
                    static_cast<unsigned long>(rootPid), static_cast<unsigned long>(hr));
            return 3;
        }
    } else {
        DWORD exclRoot = excludePid ? ResolveRootAppPid(excludePid, procs) : 0;
        if (exclRoot != 0) {
            hr = ActivateProcessLoopbackClient(
                exclRoot,
                PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE,
                audioClient
            );
        }
        if (FAILED(hr) || !audioClient) {
            hr = ActivateDefaultEndpointClient(audioClient);
        }
        if (FAILED(hr) || !audioClient) {
            fprintf(stderr, "System loopback activation failed: 0x%08lx\n", static_cast<unsigned long>(hr));
            return 4;
        }
    }

    WAVEFORMATEX targetFormat = {};
    targetFormat.wFormatTag = WAVE_FORMAT_PCM;
    targetFormat.nChannels = kTargetChannels;
    targetFormat.nSamplesPerSec = kTargetSampleRate;
    targetFormat.wBitsPerSample = kTargetBitsPerSample;
    targetFormat.nBlockAlign = (targetFormat.nChannels * targetFormat.wBitsPerSample) / 8;
    targetFormat.nAvgBytesPerSec = targetFormat.nSamplesPerSec * targetFormat.nBlockAlign;
    targetFormat.cbSize = 0;

    DWORD streamFlags = AUDCLNT_STREAMFLAGS_LOOPBACK |
                        AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;

    DWORD activeRate = kTargetSampleRate;
    WORD activeChannels = kTargetChannels;
    bool activeFloat32 = false;

    hr = audioClient->Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        streamFlags,
        2000000, // 200ms buffer in 100-ns units
        0,
        &targetFormat,
        nullptr
    );

    // Fallback to standard 48kHz / 44.1kHz stereo float32 if an audio driver rejects 16kHz mono PCM directly
    if (FAILED(hr)) {
        const DWORD fallbackRates[] = {48000, 44100};
        for (DWORD rate : fallbackRates) {
            WAVEFORMATEX floatFmt = {};
            floatFmt.wFormatTag = 3; // WAVE_FORMAT_IEEE_FLOAT
            floatFmt.nChannels = 2;
            floatFmt.nSamplesPerSec = rate;
            floatFmt.wBitsPerSample = 32;
            floatFmt.nBlockAlign = (floatFmt.nChannels * floatFmt.wBitsPerSample) / 8;
            floatFmt.nAvgBytesPerSec = floatFmt.nSamplesPerSec * floatFmt.nBlockAlign;
            floatFmt.cbSize = 0;
            hr = audioClient->Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                streamFlags,
                2000000,
                0,
                &floatFmt,
                nullptr
            );
            if (SUCCEEDED(hr)) {
                activeRate = rate;
                activeChannels = 2;
                activeFloat32 = true;
                break;
            }
        }
    }

    if (FAILED(hr)) {
        fprintf(stderr, "IAudioClient::Initialize failed: 0x%08lx\n", static_cast<unsigned long>(hr));
        return 5;
    }

    HANDLE sampleReadyEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!sampleReadyEvent) return 6;

    hr = audioClient->SetEventHandle(sampleReadyEvent);
    if (FAILED(hr)) {
        CloseHandle(sampleReadyEvent);
        fprintf(stderr, "IAudioClient::SetEventHandle failed: 0x%08lx\n", static_cast<unsigned long>(hr));
        return 7;
    }

    ComPtr<IAudioCaptureClient> captureClient;
    hr = audioClient->GetService(IID_PPV_ARGS(&captureClient));
    if (FAILED(hr) || !captureClient) {
        CloseHandle(sampleReadyEvent);
        fprintf(stderr, "IAudioClient::GetService(IAudioCaptureClient) failed: 0x%08lx\n", static_cast<unsigned long>(hr));
        return 8;
    }

    HANDLE watchThread = CreateThread(nullptr, 0, StdinWatchThread, nullptr, 0, nullptr);
    if (watchThread) CloseHandle(watchThread);

    hr = audioClient->Start();
    if (FAILED(hr)) {
        CloseHandle(sampleReadyEvent);
        fprintf(stderr, "IAudioClient::Start failed: 0x%08lx\n", static_cast<unsigned long>(hr));
        return 9;
    }

    const std::vector<int16_t> silenceChunk(kSilenceChunkSamples, 0);
    double resamplePhase = 0.0;
    const double resampleRatio = static_cast<double>(activeRate) / static_cast<double>(kTargetSampleRate);
    std::vector<float> monoAccum;

    while (!g_shouldStop) {
        DWORD waitResult = WaitForSingleObject(sampleReadyEvent, 100);
        if (g_shouldStop) break;

        if (waitResult == WAIT_TIMEOUT) {
            // When target application pauses audio playback, Windows WASAPI stops firing loopback packet events.
            // Emit 100ms of clean digital silence so Two-Pass endpoint detection immediately finalizes the last sentence!
            size_t written = fwrite(silenceChunk.data(), sizeof(int16_t), silenceChunk.size(), stdout);
            if (written != silenceChunk.size() || fflush(stdout) != 0) {
                break;
            }
            continue;
        }
        if (waitResult != WAIT_OBJECT_0) {
            break;
        }

        UINT32 packetLength = 0;
        while (SUCCEEDED(captureClient->GetNextPacketSize(&packetLength)) && packetLength > 0) {
            BYTE* pData = nullptr;
            UINT32 numFrames = 0;
            DWORD flags = 0;
            hr = captureClient->GetBuffer(&pData, &numFrames, &flags, nullptr, nullptr);
            if (FAILED(hr)) break;

            bool writeOk = true;
            if (numFrames > 0) {
                if (!activeFloat32 && activeRate == kTargetSampleRate && activeChannels == 1) {
                    if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) || pData == nullptr) {
                        std::vector<int16_t> zeros(numFrames, 0);
                        writeOk = (fwrite(zeros.data(), sizeof(int16_t), numFrames, stdout) == numFrames);
                    } else {
                        const size_t byteCount = static_cast<size_t>(numFrames) * sizeof(int16_t);
                        writeOk = (fwrite(pData, 1, byteCount, stdout) == byteCount);
                    }
                } else {
                    // Fallback float32 multi-channel -> box-averaged anti-aliased downsample to 16kHz mono int16
                    const float* fData = reinterpret_cast<const float*>(pData);
                    for (UINT32 f = 0; f < numFrames; ++f) {
                        float sample = 0.0f;
                        if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT) && fData != nullptr) {
                            for (WORD ch = 0; ch < activeChannels; ++ch) {
                                sample += fData[f * activeChannels + ch];
                            }
                            sample /= static_cast<float>(activeChannels);
                        }
                        monoAccum.push_back(sample);
                    }
                    std::vector<int16_t> outPcm;
                    while (resamplePhase + resampleRatio <= static_cast<double>(monoAccum.size())) {
                        size_t i0 = static_cast<size_t>(resamplePhase);
                        size_t i1 = std::min(monoAccum.size(), static_cast<size_t>(resamplePhase + resampleRatio));
                        float sum = 0.0f;
                        size_t cnt = 0;
                        for (size_t k = i0; k < i1; ++k) {
                            sum += monoAccum[k];
                            ++cnt;
                        }
                        float avg = cnt > 0 ? (sum / static_cast<float>(cnt)) : monoAccum[i0];
                        avg = std::max(-1.0f, std::min(1.0f, avg));
                        int32_t v = static_cast<int32_t>(avg * 32767.0f);
                        outPcm.push_back(static_cast<int16_t>(std::max(-32768, std::min(32767, v))));
                        resamplePhase += resampleRatio;
                    }
                    size_t consumed = static_cast<size_t>(resamplePhase);
                    if (consumed > 0 && consumed <= monoAccum.size()) {
                        monoAccum.erase(monoAccum.begin(), monoAccum.begin() + static_cast<ptrdiff_t>(consumed));
                        resamplePhase -= static_cast<double>(consumed);
                    }
                    if (!outPcm.empty()) {
                        writeOk = (fwrite(outPcm.data(), sizeof(int16_t), outPcm.size(), stdout) == outPcm.size());
                    }
                }
            }

            captureClient->ReleaseBuffer(numFrames);
            if (!writeOk) {
                g_shouldStop = true;
                break;
            }
        }
        if (fflush(stdout) != 0) {
            break;
        }
    }

    audioClient->Stop();
    CloseHandle(sampleReadyEvent);
    return 0;
}

} // namespace

int wmain(int argc, wchar_t* argv[]) {
    HRESULT hrCo = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool needUninit = SUCCEEDED(hrCo);

    bool listApps = false;
    bool capture = false;
    std::string mode = "system";
    DWORD targetPid = 0;
    DWORD excludePid = 0;

    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--list-apps") {
            listApps = true;
        } else if (arg == L"--capture") {
            capture = true;
        } else if (arg == L"--mode" && i + 1 < argc) {
            mode = WideToUtf8(argv[++i]);
        } else if (arg == L"--pid" && i + 1 < argc) {
            targetPid = static_cast<DWORD>(_wtoi(argv[++i]));
        } else if (arg == L"--exclude-pid" && i + 1 < argc) {
            excludePid = static_cast<DWORD>(_wtoi(argv[++i]));
        }
    }

    int exitCode = 0;
    if (listApps) {
        exitCode = RunListApps(excludePid);
    } else if (capture) {
        exitCode = RunCapture(mode, targetPid, excludePid);
    } else {
        fprintf(stderr, "Usage:\n  wasapi_loopback_helper.exe --list-apps [--exclude-pid <pid>]\n  wasapi_loopback_helper.exe --capture --mode <system|app> [--pid <pid>] [--exclude-pid <pid>]\n");
        exitCode = 1;
    }

    if (needUninit) CoUninitialize();
    return exitCode;
}
