!macro customInit
  Push $R0
  Push $R1
  Push $R2
  Push $R3

  ; 殺掉正在跑的新舊版本（舊版常駐系統匣會搶 single-instance，後端也會鎖檔）
  nsExec::Exec 'taskkill /F /IM "SpeakSlow.exe" /T'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "sherpa_server.exe" /T'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "聲聲慢.exe" /T'
  Pop $0
  Sleep 500

  ; 保留舊完整版內建的離線語音模型：
  ; 注意：electron-builder 的 initMultiUser 在管理員或全系統模式下會執行 SetShellVarContext all，
  ; 導致 NSIS 內建變數 $APPDATA / $LOCALAPPDATA 變成 C:\ProgramData，把模型複製到錯的位置。
  ; 因此這裡改用 ReadEnvStr 直接讀環境變數 APPDATA / LOCALAPPDATA / ProgramData，
  ; 並依序檢查 HKCU/HKLM ${INSTALL_REGISTRY_KEY}\InstallLocation、$INSTDIR、預設單人與全系統路徑，
  ; 以及舊版 arm64.3~arm64.6 可能誤備份進 C:\ProgramData\SpeakSlow\models\poc-sherpa 的救援路徑。
  ReadEnvStr $R1 "APPDATA"
  ReadEnvStr $R2 "LOCALAPPDATA"
  ReadEnvStr $R3 "ProgramData"
  StrCmp $R1 "" donePreserveModels

  !ifdef INSTALL_REGISTRY_KEY
    ; 1) HKCU 安裝登錄檔（electron-builder 寫入的上次實際安裝路徑）
    ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    StrCmp $R0 "" checkRegHKLM
    StrCpy $R0 "$R0\resources\sherpa-backend\poc-sherpa"
    IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels checkRegHKLM

    checkRegHKLM:
    ; 2) HKLM 安裝登錄檔
    ReadRegStr $R0 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    StrCmp $R0 "" checkInstDir
    StrCpy $R0 "$R0\resources\sherpa-backend\poc-sherpa"
    IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels checkInstDir
  !endif

  checkInstDir:
  ; 3) 目前 $INSTDIR
  StrCmp $INSTDIR "" checkDefaultLocalAppData
  StrCpy $R0 "$INSTDIR\resources\sherpa-backend\poc-sherpa"
  IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels checkDefaultLocalAppData

  checkDefaultLocalAppData:
  ; 4) 預設單人安裝路徑 %LOCALAPPDATA%\Programs\SpeakSlow
  StrCmp $R2 "" checkProgramFiles
  StrCpy $R0 "$R2\Programs\SpeakSlow\resources\sherpa-backend\poc-sherpa"
  IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels checkProgramFiles

  checkProgramFiles:
  ; 5) 全系統安裝路徑 Program Files\SpeakSlow
  StrCpy $R0 "$PROGRAMFILES64\SpeakSlow\resources\sherpa-backend\poc-sherpa"
  IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels checkProgramDataRescue

  checkProgramDataRescue:
  ; 6) 救援：舊版 arm64.3~arm64.6 在 SetShellVarContext all 下可能把模型誤備份進 ProgramData
  StrCmp $R3 "" donePreserveModels
  StrCpy $R0 "$R3\SpeakSlow\models\poc-sherpa"
  IfFileExists "$R0\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" doPreserveModels donePreserveModels

  doPreserveModels:
  CreateDirectory "$R1\speakslow\models\poc-sherpa"
  ; 不用 /XC /XN，避免略過之前失敗留下的殘缺壞檔；相同檔案 robocopy 預設自動略過，/XO 保護 AppData 內較新檔
  nsExec::Exec '"$SYSDIR\robocopy.exe" "$R0" "$R1\speakslow\models\poc-sherpa" /E /XO /R:2 /W:1 /NFL /NDL /NJH /NJS /NC /NS /NP'
  Pop $0
  ; 若 robocopy 在系統環境下未成功複製，退回 NSIS 原生 Win32 CopyFiles 保底
  IfFileExists "$R1\speakslow\models\poc-sherpa\sherpa-onnx-paraformer-zh-2023-09-14\model.int8.onnx" donePreserveModels
  CopyFiles /SILENT "$R0\*.*" "$R1\speakslow\models\poc-sherpa"

  donePreserveModels:

  ; 靜默移除舊的「聲聲慢」安裝（productName 改名前的版本）
  StrCmp $R2 "" doneCleanupOld
  IfFileExists "$R2\Programs\聲聲慢\Uninstall 聲聲慢.exe" 0 skipOldUninstall
    ExecWait '"$R2\Programs\聲聲慢\Uninstall 聲聲慢.exe" /S _?=$R2\Programs\聲聲慢'
  skipOldUninstall:
  RMDir /r "$R2\Programs\聲聲慢"
  doneCleanupOld:

  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend
