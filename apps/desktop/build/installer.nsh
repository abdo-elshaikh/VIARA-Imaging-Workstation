; Custom NSIS protocol registration for viara-desktop:// (per-user HKCU)
!macro customInstall
  WriteRegStr HKCU "Software\Classes\viara-desktop" "" "URL:VIARA Desktop Workstation Protocol"
  WriteRegStr HKCU "Software\Classes\viara-desktop" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\viara-desktop\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\viara-desktop\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\viara-desktop"
!macroend
