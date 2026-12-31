; Windows caches icons by file path. Folder Tidy installs to the same path every
; time, so a copy installed before the app had its own icon keeps showing the
; Electron one. Telling the shell that associations changed makes it reload them.
!macro customInstall
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; Right-click > Send small, for this Windows user only (no admin needed).
  ; Shown on the picture types Send small can shrink.
  !insertmacro SendSmallMenu ".jpg"
  !insertmacro SendSmallMenu ".jpeg"
  !insertmacro SendSmallMenu ".png"
  !insertmacro SendSmallMenu ".webp"
  !insertmacro SendSmallMenu ".pdf"
!macroend

!macro customUnInstall
  !insertmacro SendSmallRemove ".jpg"
  !insertmacro SendSmallRemove ".jpeg"
  !insertmacro SendSmallRemove ".png"
  !insertmacro SendSmallRemove ".webp"
  !insertmacro SendSmallRemove ".pdf"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro SendSmallMenu EXT
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\SendSmall" "" "Send small"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\SendSmall" "Icon" "$INSTDIR\Folder Tidy.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\SendSmall\command" "" '"$INSTDIR\Folder Tidy.exe" "%1"'
!macroend

!macro SendSmallRemove EXT
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\SendSmall"
!macroend
