!macro customInstall
  ; Allow Global File Manager through Windows Defender Firewall for Private & Public Wi-Fi sharing + mDNS discovery
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (Port 8080)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Global File Manager (Port 8080)" dir=in action=allow protocol=TCP localport=8080,18880 profile=private,public'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (mDNS)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Global File Manager (mDNS)" dir=in action=allow protocol=UDP localport=5353 profile=private,public'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (Port 8080)"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Global File Manager (mDNS)"'
!macroend
