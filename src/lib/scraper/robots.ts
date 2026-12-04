/** Match a URL against robots.txt rules, including query strings. */
export function robotsPathDisallowed(robots: string, target: URL | string): boolean {
  let path: string;
  try {
    const url = target instanceof URL ? target : new URL(target, "https://robots.invalid");
    path = `${url.pathname}${url.search}`;
  } catch {
    path = target.toString();
  }
  const lines = robots.split(/\r?\n/).map((line) => line.trim());
  let inStar = false;
  const rules: { allow: boolean; specificity: number }[] = [];
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    const split = line.indexOf(":");
    if (split < 0) continue;
    const key = line.slice(0, split).trim().toLowerCase();
    const value = line.slice(split + 1).trim();
    if (key === "user-agent") { inStar = value === "*"; continue; }
    if (!inStar || (key !== "allow" && key !== "disallow") || !value) continue;
    const terminal = value.endsWith("$");
    const pattern = terminal ? value.slice(0, -1) : value;
    const escaped = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    const match = new RegExp(`^${escaped}${terminal ? "$" : ""}`).exec(path);
    if (match) rules.push({ allow: key === "allow", specificity: match[0].length });
  }
  rules.sort((a, b) => b.specificity - a.specificity || Number(b.allow) - Number(a.allow));
  return rules[0] ? !rules[0].allow : false;
}
