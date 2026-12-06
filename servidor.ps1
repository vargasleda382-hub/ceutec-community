# Servidor web local para Ceutec Community.
# Sirve esta carpeta en http://localhost:8080 (los videos de YouTube no funcionan abriendo el archivo directamente).
param([int]$puerto = 8080, [switch]$sinNavegador)
$carpeta = $PSScriptRoot
$tipos = @{ ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css"; ".png" = "image/png"; ".jpg" = "image/jpeg"; ".svg" = "image/svg+xml"; ".ico" = "image/x-icon"; ".json" = "application/manifest+json; charset=utf-8" }
$servidor = New-Object System.Net.HttpListener
$servidor.Prefixes.Add("http://localhost:$puerto/")
$servidor.Start()
Write-Host "Ceutec Community abierto en http://localhost:$puerto  (cierre esta ventana para apagarlo)"
if (-not $sinNavegador) { Start-Process "http://localhost:$puerto/" }
while ($servidor.IsListening) {
  # Si el navegador corta una conexión a la mitad, el servidor sigue funcionando
  try {
    $ctx = $servidor.GetContext()
    $ruta = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart("/"))
    if ($ruta -eq "") { $ruta = "index.html" }
    $archivo = [IO.Path]::GetFullPath((Join-Path $carpeta $ruta))
    if ($archivo.StartsWith($carpeta) -and (Test-Path $archivo -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($archivo)
        $tipo = $tipos[[IO.Path]::GetExtension($archivo).ToLower()]
        $ctx.Response.ContentType = $(if ($tipo) { $tipo } else { "application/octet-stream" })
        # Sin caché: siempre se ve la versión más nueva (no hace falta Ctrl + F5)
        $ctx.Response.Headers.Add("Cache-Control", "no-cache")
        $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
        $ctx.Response.StatusCode = 404
    }
    $ctx.Response.Close()
  } catch {
    try { $ctx.Response.Abort() } catch { }
  }
}
