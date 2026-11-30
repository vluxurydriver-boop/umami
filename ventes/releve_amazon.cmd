@echo off
rem Releve Amazon Partenaires du jour (tache Windows "Releve Amazon Partenaires").
rem 1. Claude lit la page Gains dans le Chrome GTA Inside et ecrit donnees\releve-amazon.json.
rem 2. amazon.mjs envoie les jours d'avant-hier et plus anciens au site Ventes d'Umami, sans doublon.
cd /d D:\Projets\vllv-stats\ventes
if not exist donnees mkdir donnees
rem Plusieurs departs par jour (horaires, ouverture de session, deverrouillage). depart.mjs : code 2 = rien a faire
rem (releve du jour deja fait, 3 essais dans la journee, ou dernier essai il y a moins d'une heure) : Claude n'est pas appele.
rem Le test passe par || : %errorlevel% seul ne voit pas un journal verrouille.
node depart.mjs donnees\releve-amazon.json donnees\essais-amazon.json >> donnees\journal-amazon.txt 2>&1 || goto arret
echo ==== %date% %time% >> donnees\journal-amazon.txt
if exist donnees\releve-amazon.json del donnees\releve-amazon.json
"C:\Users\val-l\.local\bin\claude.exe" -p --chrome --model sonnet --permission-mode acceptEdits --allowedTools "Skill,ToolSearch,Read,Write,mcp__claude-in-chrome" -- "Utilise le skill releve-amazon : releve la page Gains et ecris D:/Projets/vllv-stats/ventes/donnees/releve-amazon.json." < NUL >> donnees\journal-amazon.txt 2>&1
if not exist donnees\releve-amazon.json goto :eof
node amazon.mjs donnees\releve-amazon.json >> donnees\journal-amazon.txt 2>&1
exit /b %errorlevel%
:arret
if %errorlevel% neq 2 exit /b 1
rem Releve deja la (fait a la main, ou envoi rate) : on envoie ce qui manque, sans doublon et sans appeler Claude.
if exist donnees\releve-amazon.json node amazon.mjs donnees\releve-amazon.json >> donnees\journal-amazon.txt 2>&1
exit /b %errorlevel%
