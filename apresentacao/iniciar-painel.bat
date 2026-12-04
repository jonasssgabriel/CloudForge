@echo off
chcp 65001 >nul
rem Bonus da apresentacao: liga a ponte do painel e abre os slides no navegador.
rem Antes: ServicoNomes, ServicoHistorico, Servidor50051 e Servidor50052 rodando (NetBeans ou scripts).
set "JAVA_HOME=C:\Program Files\Apache NetBeans\jdk"
set "PATH=%JAVA_HOME%\bin;C:\Program Files\Apache NetBeans\java\maven\bin;%PATH%"
cd /d "%~dp0ponte"
if not exist target\cp.txt (
  echo Compilando a ponte pela primeira vez...
  call mvn -q clean package || ( echo ERRO ao compilar & pause & exit /b 1 )
  call mvn -q dependency:build-classpath -Dmdep.outputFile=target\cp.txt
)
for /f "usebackq delims=" %%C in ("target\cp.txt") do set "CP=%%C"
start "" http://localhost:8090/
java -Dstdout.encoding=UTF-8 -cp target\classes;%CP% com.mycompany.painelcloudforge.PontePainel ..
pause
