/**
 * Risk Calculator — combines Aurigin deepfake score and keyword score
 * into a final risk level.
 *
 * Logic:
 *   Dangerous  → auriginScore >= 70 OR keywordScore >= 70
 *   Suspicious → auriginScore >= 40 OR keywordScore >= 40
 *   Safe       → everything else
 */
export function calculateRiskLevel(
  auriginScore: number,
  keywordScore: number
): "Safe" | "Suspicious" | "Dangerous" {
  if (auriginScore >= 70 || keywordScore >= 70) return "Dangerous";
  if (auriginScore >= 40 || keywordScore >= 40) return "Suspicious";
  return "Safe";
}
