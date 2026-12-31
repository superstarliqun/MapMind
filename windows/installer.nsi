Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MapMindWebView2"
!define DESKTOP_SHORTCUT "$DESKTOP\MapMind（轻量版）.lnk"

Name "MapMind"
OutFile "${OUTPUT_EXE}"
InstallDir "$LOCALAPPDATA\Programs\MapMind-WebView2"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompress auto
SetCompressor /SOLID lzma

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "创建桌面快捷方式"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!define MUI_FINISHPAGE_RUN_FUNCTION CreateDesktopShortcut
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "此安装包需要 64 位 Windows。"
    Abort
  ${EndIf}
FunctionEnd

Function CreateDesktopShortcut
  SetOutPath "$INSTDIR"
  ClearErrors
  CreateShortCut "${DESKTOP_SHORTCUT}" "$INSTDIR\MapMind.exe"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法创建桌面快捷方式。可以从开始菜单打开 MapMind。"
  ${Else}
    WriteRegStr HKCU "${UNINSTALL_KEY}" "DesktopShortcut" "$INSTDIR"
  ${EndIf}
FunctionEnd

Section "MapMind" SEC_APP
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=MapMind.exe" "${APP_EXE}"
  ExecWait '"$PLUGINSDIR\MapMind.exe" --check-webview2' $0
  ${If} $0 != 0
    DetailPrint "正在安装 Microsoft Edge WebView2 Runtime…"
    File "/oname=MicrosoftEdgeWebview2Setup.exe" "${BOOTSTRAPPER_EXE}"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $0
    ExecWait '"$PLUGINSDIR\MapMind.exe" --check-webview2' $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "无法安装 WebView2 Runtime。请联网重试，或先安装 Microsoft Edge WebView2 Runtime。"
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}

  ClearErrors
  SetOutPath "$INSTDIR"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "无法写入所选安装目录。请选择当前用户有写入权限的文件夹。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  CopyFiles /SILENT "$PLUGINSDIR\MapMind.exe" "$INSTDIR\MapMind.exe"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "无法写入 MapMind。请关闭正在运行的 MapMind，并确认所选目录有写入权限。"
    SetErrorLevel 1
    Quit
  ${EndIf}
  File "/oname=MapMind-LICENSES.txt" "${NOTICES_FILE}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\MapMind"
  CreateShortCut "$SMPROGRAMS\MapMind\MapMind.lnk" "$INSTDIR\MapMind.exe"
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
    Delete "${DESKTOP_SHORTCUT}"
    DeleteRegValue HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
  ${EndIf}
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "MapMind"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\MapMind.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetOutPath "$TEMP"
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
  ${If} $0 == $INSTDIR
    Delete "${DESKTOP_SHORTCUT}"
    DeleteRegValue HKCU "${UNINSTALL_KEY}" "DesktopShortcut"
  ${EndIf}
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 == $INSTDIR
    Delete "$SMPROGRAMS\MapMind\MapMind.lnk"
    RMDir "$SMPROGRAMS\MapMind"
    DeleteRegKey HKCU "${UNINSTALL_KEY}"
  ${EndIf}
  Delete "$INSTDIR\MapMind.exe"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$INSTDIR\MapMind-LICENSES.txt"
  RMDir "$INSTDIR"
SectionEnd
