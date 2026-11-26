@echo off
rem Releve Amazon Partenaires du matin (tache Windows "Releve Amazon Partenaires").
rem 1. Claude lit la page Gains dans le Chrome GTA Inside et ecrit donnees\releve-amazon.json.
rem 2. amazon.mjs envoie les jours d'avant-hier et plus anciens au site Ventes d'Umami, sans doublon.
cd /d D:\Projets\vllv-stats\ventes
if not exist donnees mkdir donnees
echo ==== %date% %time% >> donnees\journal-amazon.txt
if exist donnees\releve-amazon.json del donnees\releve-amazon.json
"C:\Users\val-l\.local\bin\claude.exe" -p --chrome --model sonnet --permission-mode acceptEdits --allowedTools "Skill,ToolSearch,Read,Write,mcp__claude-in-chrome" -- "Utilise le skill releve-amazon : releve la page Gains et ecris D:/Projets/vllv-stats/ventes/donnees/releve-amazon.json." < NUL >> donnees\journal-amazon.txt 2>&1
if not exist donnees\releve-amazon.json goto :eof
node amazon.mjs donnees\releve-amazon.json >> donnees\journal-amazon.txt 2>&1
