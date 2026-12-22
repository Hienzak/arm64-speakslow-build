!macro customInit
  ; 殺掉正在跑的新舊版本（舊版常駐系統匣會搶 single-instance）
  nsExec::Exec 'taskkill /F /IM "SpeakSlow.exe" /T'
  Pop $0
  nsExec::Exec 'taskkill /F /IM "聲聲慢.exe" /T'
  Pop $0
  Sleep 500

  ; 保留舊完整版內建的離線語音模型：
  ; 在 NSIS 清空舊安裝目錄之前，若偵測到原本完整版的 poc-sherpa 模型，
  ; 先自動複製（只補缺檔、不覆蓋較新檔）到 %APPDATA%\SpeakSlow\models\poc-sherpa。
  ; 如此曾裝過完整版的使用者，後續更新只需安裝 168 MB 輕量版即可沿用模型、免重抓。
  IfFileExists "$INSTDIR\resources\sherpa-backend\poc-sherpa\*.*" 0 checkDefaultModels
    CreateDirectory "$APPDATA\SpeakSlow\models\poc-sherpa"
    nsExec::Exec 'robocopy "$INSTDIR\resources\sherpa-backend\poc-sherpa" "$APPDATA\SpeakSlow\models\poc-sherpa" /E /XC /XN /XO /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS /NP'
    Pop $0
    Goto donePreserveModels
  checkDefaultModels:
  IfFileExists "$LOCALAPPDATA\Programs\SpeakSlow\resources\sherpa-backend\poc-sherpa\*.*" 0 donePreserveModels
    CreateDirectory "$APPDATA\SpeakSlow\models\poc-sherpa"
    nsExec::Exec 'robocopy "$LOCALAPPDATA\Programs\SpeakSlow\resources\sherpa-backend\poc-sherpa" "$APPDATA\SpeakSlow\models\poc-sherpa" /E /XC /XN /XO /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS /NP'
    Pop $0
  donePreserveModels:

  ; 靜默移除舊的「聲聲慢」安裝（productName 改名前的版本）
  IfFileExists "$LOCALAPPDATA\Programs\聲聲慢\Uninstall 聲聲慢.exe" 0 skipOldUninstall
    ExecWait '"$LOCALAPPDATA\Programs\聲聲慢\Uninstall 聲聲慢.exe" /S _?=$LOCALAPPDATA\Programs\聲聲慢'
  skipOldUninstall:
  RMDir /r "$LOCALAPPDATA\Programs\聲聲慢"
!macroend
