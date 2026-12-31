$ErrorActionPreference = 'Stop'
$privateDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) '.local'
if (-not (Test-Path -LiteralPath $privateDirectory)) { New-Item -ItemType Directory -Path $privateDirectory -Force | Out-Null }
$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemIdentity = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$directoryInfo = Get-Item -LiteralPath $privateDirectory
$acl = $directoryInfo.GetAccessControl([Security.AccessControl.AccessControlSections]::Access)
$acl.SetAccessRuleProtection($true, $false)
foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleSpecific($rule) }
$inheritance = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
$propagation = [Security.AccessControl.PropagationFlags]::None
$allow = [Security.AccessControl.AccessControlType]::Allow
$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($currentIdentity, 'FullControl', $inheritance, $propagation, $allow)))
$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($systemIdentity, 'FullControl', $inheritance, $propagation, $allow)))
$directoryInfo.SetAccessControl($acl)
Write-Host 'Private app storage is restricted to this Windows account and SYSTEM.'
