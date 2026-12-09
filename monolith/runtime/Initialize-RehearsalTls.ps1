#Requires -Version 7
# Creates the local Mailpit STARTTLS pair (self-signed, localhost, 825 days) when it is missing.
# mtos.ps1 runs this before Compose mounts the files, so Docker never creates a folder at a
# missing path. It never overwrites a pair, writes no passphrase, and keeps the key only in the
# gitignored monolith/runtime/rehearsal-tls folder. Production supplies real files through
# MAIL_TLS_CERT and MAIL_TLS_KEY instead; neither file is ever committed.
[CmdletBinding()]
param([string]$Dir = (Join-Path $PSScriptRoot 'rehearsal-tls'))
$ErrorActionPreference = 'Stop'

$crt = Join-Path $Dir 'server.crt'
$key = Join-Path $Dir 'server.key'
$hasCrt = Test-Path -LiteralPath $crt -PathType Leaf
$hasKey = Test-Path -LiteralPath $key -PathType Leaf
if ($hasCrt -and $hasKey) {
    Write-Output 'Mail rehearsal TLS pair is present; left as it is.'
    return
}
if ($hasCrt -or $hasKey) {
    throw "Mail rehearsal TLS: only one of server.crt and server.key exists in $Dir. Nothing was written. Remove the stray file, or point MAIL_TLS_CERT and MAIL_TLS_KEY at a matching pair."
}

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$rsa = [System.Security.Cryptography.RSA]::Create(2048)
$subject = [System.Security.Cryptography.X509Certificates.X500DistinguishedName]::new('CN=localhost')
$request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
    $subject, $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
    [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)

$san = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$san.AddDnsName('localhost')
$san.AddIpAddress([System.Net.IPAddress]::Loopback)
$request.CertificateExtensions.Add($san.Build())
$request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
$usage = [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment
$request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($usage, $true))
$serverAuth = [System.Security.Cryptography.OidCollection]::new()
[void]$serverAuth.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1', 'serverAuth'))
$request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($serverAuth, $false))
$request.CertificateExtensions.Add([System.Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($request.PublicKey, $false))

$notBefore = [DateTimeOffset]::UtcNow.AddDays(-1)
$notAfter = [DateTimeOffset]::UtcNow.AddDays(825)
$certificate = $request.CreateSelfSigned($notBefore, $notAfter)
[IO.File]::WriteAllText($crt, $certificate.ExportCertificatePem())
[IO.File]::WriteAllText($key, $rsa.ExportPkcs8PrivateKeyPem())
Write-Output 'Created the mail rehearsal TLS pair (self-signed, localhost, 825 days). Nothing was printed.'
