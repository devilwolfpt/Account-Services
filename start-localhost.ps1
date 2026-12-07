param(
    [ValidateRange(1, 65535)]
    [int]$Port = 5500
)

$ErrorActionPreference = 'Stop'
$ProjectDirectory = $PSScriptRoot

# Prefer the Python launcher on Windows, then fall back to `python`.
$PythonCommand = Get-Command py -ErrorAction SilentlyContinue
$PythonArguments = @('-3', '-m', 'http.server', "$Port", '--bind', '127.0.0.1', '--directory', $ProjectDirectory)

if (-not $PythonCommand) {
    $PythonCommand = Get-Command python -ErrorAction SilentlyContinue
    $PythonArguments = @('-m', 'http.server', "$Port", '--bind', '127.0.0.1', '--directory', $ProjectDirectory)
}

if (-not $PythonCommand) {
    Write-Error 'Python não foi encontrado. Instala Python 3 e volta a executar este script.'
    exit 1
}

$Address = "http://localhost:$Port/auth.html"
Write-Host "A servir o projeto em: $Address" -ForegroundColor Cyan
Write-Host 'Mantém esta janela aberta. Para parar o servidor, carrega Ctrl+C.' -ForegroundColor Yellow
Write-Host ''

& $PythonCommand.Source @PythonArguments
