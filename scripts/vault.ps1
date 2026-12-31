param([ValidateSet('Protect','Unprotect')][string]$Mode)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inputText = [Console]::In.ReadToEnd()
$request = $inputText | ConvertFrom-Json
if ($Mode -eq 'Protect') {
    $bytes = [Text.Encoding]::UTF8.GetBytes([string]$request.value)
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($protected))
} else {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([string]$request.value), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes))
}
