@echo off
rem ダブルクリックでゲームを起動する。文字コードは Shift_JIS、改行は CRLF のままにすること。
title おかえりを待つ街
cd /d "%~dp0"

rem 続きは、ブラウザーがアドレスごとに分けて保存する。見失わないように、いつも同じ番号で開く。
set "PORT=5173"
set "GAME=http://localhost:%PORT%/"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js が見つかりません。
  echo https://nodejs.org/ から Node.js 24 を入れて、もう一度 start.bat を開いてください。
  pause
  exit /b 1
)

if not exist node_modules\vite (
  echo はじめての起動なので、必要な部品を入れます。少し時間がかかります。
  call npm install
  if errorlevel 1 (
    echo 部品を入れられませんでした。インターネットにつながっているか確かめて、もう一度開いてください。
    pause
    exit /b 1
  )
)

rem 古い Windows には curl が入っていない。そのときは、確かめずに起動する。
where curl >nul 2>nul
if errorlevel 1 goto begin

rem 前の黒い画面が残っていて、ゲームがもう動いているなら、それを開く。このゲームかどうかは、index.html の application-name で見分ける。
curl -s -m 5 --noproxy "*" "%GAME%" 2>nul | findstr /c:"okaeri" >nul
if not errorlevel 1 goto running

rem だれも使っていない番号なら、つながらないので 7 が返る。
curl -s -m 5 --noproxy "*" -o nul "%GAME%" 2>nul
if %errorlevel%==7 goto begin

echo いつもの場所（%PORT%番）を、ほかのソフトが使っています。
echo そのソフトを終わらせてから開き直すと、いつもの続きから遊べます。
echo このまま進むと、別の場所で開きます。そこには、いつもの続きはありません。
pause
echo ゲームを起動します。まもなくブラウザーが開きます。
echo 遊び終わったら、この黒い画面を閉じてください。
call npm run dev -- --open --bypass-lock
goto stopped

:begin
echo ゲームを起動します。まもなくブラウザーが開きます。
echo 遊び終わったら、この黒い画面を閉じてください。
rem ほかの番号でこのゲームが動いていても始められるように、Vite の二重起動の確認を外す。
call npm run dev -- --port %PORT% --strictPort --open --bypass-lock

:stopped
echo.
echo ゲームが止まりました。
pause
exit /b 0

:running
echo ゲームは、もう動いています。ブラウザーで開きます。
echo 遊び終わったら、先に開いたほうの黒い画面を閉じてください。この画面は、まもなく閉じます。
start "" "%GAME%"
timeout /t 10 >nul
exit /b 0
