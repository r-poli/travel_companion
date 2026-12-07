@echo off
rem One-time setup for Photo Atlas: installs the Python packages it needs and puts a shortcut on the Desktop.
cd /d "%~dp0"
echo Installing the packages Photo Atlas needs (from pypi.org)...
python -m pip install -r requirements.txt
if errorlevel 1 (
  echo.
  echo The packages could not be installed. Check the internet connection and that Python is installed.
  pause
  exit /b 1
)
echo.
echo Installing the iPhone reader (from pypi.org). This one is larger and can take a few minutes...
python -m pip install -r requirements-iphone.txt
if errorlevel 1 (
  echo.
  echo The iPhone reader could not be installed. Everything else works: on the Backup tab,
  echo copy the photos off the phone with Windows and use "From a folder" instead.
  echo.
)
python -m photoatlas --make-shortcut
if errorlevel 1 (
  echo.
  echo The shortcut could not be created. You can still start the app with "Photo Atlas.bat".
  pause
  exit /b 1
)
echo.
echo Done. Start the app with the "Photo Atlas" shortcut on your Desktop.
pause
