export function normalizeTmdbCredential(value) {
  let credential = String(value || "").trim();

  if (
    credential.length >= 2 &&
    ((credential.startsWith('"') && credential.endsWith('"')) ||
      (credential.startsWith("'") && credential.endsWith("'")))
  ) {
    credential = credential.slice(1, -1).trim();
  }

  credential = credential.replace(/^Bearer\s+/i, "");
  return credential.replace(/\s+/g, "");
}

export function getTmdbCredentialType(value) {
  const credential = normalizeTmdbCredential(value);
  if (!credential) return "empty";
  return /^[a-f\d]{32}$/i.test(credential) ? "api-key" : "read-token";
}
