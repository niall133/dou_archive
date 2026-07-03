import assert from "node:assert/strict";
import { getTmdbCredentialType, normalizeTmdbCredential } from "../tmdb-auth.mjs";

assert.equal(normalizeTmdbCredential("  Bearer eyJ.abc.xyz  "), "eyJ.abc.xyz");
assert.equal(normalizeTmdbCredential('"eyJ.abc.xyz"'), "eyJ.abc.xyz");
assert.equal(normalizeTmdbCredential("eyJ.abc\n.xyz"), "eyJ.abc.xyz");
assert.equal(getTmdbCredentialType("0123456789abcdef0123456789abcdef"), "api-key");
assert.equal(getTmdbCredentialType("eyJhbGciOiJIUzI1NiJ9.payload.signature"), "read-token");
assert.equal(getTmdbCredentialType(""), "empty");

console.log("TMDB credential tests passed.");
