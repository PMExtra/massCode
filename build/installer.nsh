; Удаляет запись автозапуска, которую создаёт app.setLoginItemSettings
; (имя значения задано в src/main/loginItem.ts). При обновлении старая версия
; тоже деинсталлируется, поэтому запись сохраняется, если ${isUpdated}.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "massCode"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "massCode"
  ${endIf}
!macroend
