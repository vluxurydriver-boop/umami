// Vrai si ce module est le script lancé par node, y compris par un lien de dossier
// (le dossier s’ouvre aussi par C:\Users\val-l\Projets → D:\Projets). Node donne au module
// son chemin réel ; process.argv[1] garde le chemin tapé : on compare les deux chemins réels.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function lanceDirectement(urlModule) {
  const lance = process.argv[1];
  if (!lance) return false;
  try {
    return realpathSync(lance) === realpathSync(fileURLToPath(urlModule));
  } catch {
    return false;
  }
}
