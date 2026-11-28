!macro customInstall
  ; Allow Global File Manager through Windows Defender Firewall for Private LAN sharing
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (Port 8080)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Global File Manager (Port 8080)" dir=in action=allow protocol=TCP localport=8080 profile=private'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (Port 8080)"'
!macroend
