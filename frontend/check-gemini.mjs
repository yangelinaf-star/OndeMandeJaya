import { checkGeminiAccess, ScanError } from "./gemini.mjs";

try {
  await checkGeminiAccess();
  console.log("Gemini accepted the key and completed a text-only test with the configured model.");
} catch (error) {
  console.error(error instanceof ScanError ? `${error.code}: ${error.message}` : "GEMINI_CHECK_FAILED: The test could not complete.");
  process.exitCode = 1;
}
