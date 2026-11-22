/**
 * Rule-based skill extraction (no AI). Used to pick the right CV for a job and for rule scoring.
 * Terms are lowercase; multi-word terms and symbols (c++, c#, node.js) are matched on non-alphanumeric boundaries.
 */
export const SKILL_DICTIONARY: string[] = [
  // languages
  "javascript", "typescript", "python", "java", "kotlin", "swift", "objective-c", "c", "c++", "c#", "go", "golang", "rust",
  "ruby", "php", "scala", "elixir", "erlang", "haskell", "clojure", "dart", "r", "matlab", "perl", "lua", "julia", "sql",
  "bash", "shell", "powershell", "solidity", "fortran", "cobol", "vba", "assembly", "html", "css", "sass", "graphql",
  // frontend / mobile
  "react", "react native", "next.js", "vue", "nuxt", "angular", "svelte", "redux", "tailwind", "bootstrap", "jquery",
  "webpack", "vite", "flutter", "android", "ios", "swiftui", "xamarin", "electron", "three.js", "d3", "storybook",
  // backend
  "node.js", "express", "nestjs", "django", "flask", "fastapi", "spring", "spring boot", "rails", "laravel", ".net",
  "asp.net", "graphql", "rest", "grpc", "microservices", "websockets", "kafka", "rabbitmq", "redis", "celery",
  // data stores
  "postgresql", "postgres", "mysql", "sqlite", "mongodb", "dynamodb", "cassandra", "elasticsearch", "snowflake",
  "bigquery", "redshift", "oracle", "sql server", "firebase", "supabase", "neo4j", "clickhouse",
  // cloud / devops
  "aws", "azure", "gcp", "google cloud", "docker", "kubernetes", "terraform", "ansible", "jenkins", "github actions",
  "gitlab ci", "ci/cd", "linux", "nginx", "serverless", "lambda", "cloudflare", "vercel", "heroku", "prometheus",
  "grafana", "datadog", "helm", "devops", "sre", "networking", "git",
  // data / ml
  "machine learning", "deep learning", "nlp", "computer vision", "pytorch", "tensorflow", "keras", "scikit-learn",
  "pandas", "numpy", "spark", "hadoop", "airflow", "dbt", "etl", "data analysis", "data engineering", "data science",
  "statistics", "tableau", "power bi", "looker", "excel", "llm", "generative ai", "langchain", "mlops", "jupyter",
  "a/b testing", "forecasting", "data visualization", "reinforcement learning", "opencv", "hugging face",
  // testing / quality / security
  "jest", "cypress", "playwright", "selenium", "pytest", "junit", "unit testing", "qa", "test automation", "tdd",
  "cybersecurity", "penetration testing", "siem", "iam", "owasp", "soc 2", "iso 27001", "cryptography",
  // design
  "figma", "sketch", "adobe xd", "photoshop", "illustrator", "indesign", "after effects", "premiere pro", "ui design",
  "ux design", "ux research", "user research", "wireframing", "prototyping", "design systems", "accessibility",
  "motion design", "branding", "typography", "blender", "3d modeling", "autocad", "solidworks", "revit",
  // product / project
  "product management", "project management", "agile", "scrum", "kanban", "jira", "confluence", "roadmapping",
  "stakeholder management", "pmp", "prince2", "okrs", "product strategy", "requirements gathering",
  // marketing / sales
  "seo", "sem", "google ads", "facebook ads", "content marketing", "email marketing", "social media",
  "copywriting", "google analytics", "hubspot", "salesforce", "marketo", "mailchimp", "crm", "growth marketing",
  "performance marketing", "brand strategy", "public relations", "market research", "lead generation", "b2b sales",
  "account management", "business development", "customer success", "cold calling", "negotiation",
  // finance / accounting / ops
  "accounting", "bookkeeping", "financial modeling", "financial analysis", "valuation", "budgeting", "forecasting",
  "audit", "tax", "gaap", "ifrs", "quickbooks", "sap", "netsuite", "xero", "fp&a", "investment banking",
  "private equity", "risk management", "compliance", "aml", "kyc", "payroll", "procurement", "supply chain",
  "logistics", "operations", "inventory management", "erp", "cfa", "cpa", "acca",
  // hr / support / other
  "recruiting", "talent acquisition", "onboarding", "hris", "customer service", "technical support", "zendesk",
  "help desk", "itil", "technical writing", "documentation", "teaching", "tutoring", "research", "lab",
  "public speaking", "leadership", "mentoring", "communication", "teamwork", "problem solving",
  // engineering domains
  "embedded", "firmware", "fpga", "verilog", "vhdl", "pcb design", "iot", "robotics", "ros", "plc", "cad",
  "mechanical engineering", "electrical engineering", "civil engineering", "blockchain", "web3", "game development",
  "unity", "unreal engine", "ar/vr", "distributed systems", "system design", "algorithms", "data structures",
  "oop", "functional programming", "api design", "backend", "frontend", "full stack", "mobile", "web development",
  "cloud", "security", "data", "healthcare", "fintech", "e-commerce", "saas",
];

const DICT = [...new Set(SKILL_DICTIONARY)];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const MATCHERS = DICT.map((term) => [term, new RegExp(`(?<![a-z0-9+#.])${escape(term)}(?![a-z0-9+#])`, "i")] as const);

/** Mixed-case or all-caps tokens that look like tech names but aren't in the dictionary. */
const NOT_TECH = new Set(["cv", "usa", "uk", "gpa", "ceo", "cto", "cfo", "llc", "inc", "ltd", "phd", "bsc", "msc", "ba", "bs", "ms", "mba", "pdf", "am", "pm", "id", "ok", "us", "eu", "ui", "ux", "it", "hr"]);

export function extractKeywords(text: string): string[] {
  const found = new Set<string>();
  for (const [term, re] of MATCHERS) if (re.test(text)) found.add(term);
  // Single-letter languages are too ambiguous in prose; keep only when written in a list-like context.
  for (const t of ["c", "r"]) if (found.has(t) && !new RegExp(`(^|[,/|•·(]\\s*)${t}(\\s*[,/|•·)]|$)`, "im").test(text)) found.delete(t);
  if (found.has("go") && !/\bgo(lang)?\b\s*[,/|)]|[,/|(]\s*go\b/i.test(text)) found.delete("go");
  const counts = new Map<string, number>();
  for (const tok of text.match(/\b(?:[A-Z][a-z]+[A-Z][A-Za-z0-9]*|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z]{2,6}[0-9]?)\b/g) ?? []) {
    const k = tok.toLowerCase();
    if (!NOT_TECH.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  for (const [k, n] of counts) if (n >= 2) found.add(k);
  return [...found];
}
