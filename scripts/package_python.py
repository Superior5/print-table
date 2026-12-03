from pathlib import Path
import subprocess,sys,os,platform
root=Path(__file__).resolve().parents[1]
os.environ['PYINSTALLER_CONFIG_DIR']=str(root/'tmp/pyinstaller-cache')
os.environ['CLANG_MODULE_CACHE_PATH']=str(root/'tmp/clang-cache')
subprocess.run([sys.executable,'-m','PyInstaller','--noconfirm','--clean','--onedir','--name','pdf-engine','--distpath',str(root/'build'),'--workpath',str(root/'tmp/pyinstaller'),'--specpath',str(root/'tmp'),'--add-data',str(root/'python/assets')+os.pathsep+'assets',str(root/'python/engine.py')],check=True,cwd=root)
if sys.platform=='darwin':
 subprocess.run(['xcrun','swiftc','-target',platform.machine()+'-apple-macos13.0','-O',str(root/'scripts/print-helper.swift'),'-o',str(root/'build/print-helper'),'-framework','Cocoa','-framework','PDFKit'],check=True,cwd=root)
