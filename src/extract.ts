/**
 * Extrait le code d'une réponse de modèle.
 *
 * Les modèles entourent généralement le code de blocs Markdown (```ts … ```),
 * parfois précédés d'explications. On retient le bloc le plus long dont le
 * langage correspond (ou n'importe quel bloc à défaut) ; sans bloc, on
 * considère que la réponse entière est du code.
 */
export function extractCode(response: string, language: "typescript" | "java"): string {
  const blocks = [...response.matchAll(/```([\w+-]*)[^\n]*\n([\s\S]*?)```/g)].map((m) => ({
    lang: m[1].toLowerCase(),
    code: m[2],
  }));

  const accepted = language === "java" ? ["java"] : ["ts", "typescript", "js", "javascript"];
  const matching = blocks.filter((b) => accepted.includes(b.lang));
  const pool = matching.length > 0 ? matching : blocks;

  let code: string;
  if (pool.length > 0) {
    code = pool.reduce((a, b) => (b.code.length > a.code.length ? b : a)).code;
  } else {
    // Bloc ouvert mais jamais fermé (réponse tronquée).
    const open = response.match(/```[\w+-]*[^\n]*\n([\s\S]*)$/);
    code = open ? open[1] : response;
  }

  code = code.trim();
  if (!code) throw new Error("La réponse du modèle ne contient aucun code exploitable.");
  return code + "\n";
}

/** Vérifications rapides avant d'écrire le fichier, pour éviter d'enregistrer du texte libre. */
export function looksLikeTest(code: string, language: "typescript" | "java"): boolean {
  if (language === "java") return /@Test\b/.test(code) && /class\s+\w+/.test(code);
  return /\b(describe|it|test)\s*\(/.test(code);
}
