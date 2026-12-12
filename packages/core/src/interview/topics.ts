import type { RoleArchetype } from "../schema/enums.js";
import type { RoundType } from "./schema.js";

/**
 * Interview topic taxonomy (plan §2) — DATA, so prep plans, question tagging and the prior
 * table all speak the same ids. Ids are `<group>.<name>` and never change meaning once
 * stored (questions keep them); add new ones rather than renaming.
 *
 * `cues` are whole-word regexes over question text / round notes (`topicsInText`): a
 * question "find the longest substring without repeating characters" is sliding window.
 * They're deliberately conservative — an untagged question is better than a mis-tagged one.
 */

export type TopicGroup =
  | "dsa"
  | "lld"
  | "machine_coding"
  | "hld"
  | "concurrency"
  | "databases"
  | "language"
  | "ai_ml"
  | "behavioral"
  | "domain";

export interface InterviewTopic {
  id: string;
  label: string;
  group: TopicGroup;
  /** regex sources (case-insensitive, matched whole-word-ish) that tag free text with this topic */
  cues?: readonly string[];
}

export const INTERVIEW_TOPICS: readonly InterviewTopic[] = [
  // ── DSA patterns (the LeetCode-pattern view most Indian + US loops are prepped in) ──
  { id: "dsa.arrays_hashing", label: "Arrays & hashing", group: "dsa", cues: ["hash ?map", "hash ?set", "anagram", "two sum", "prefix sums?", "subarray sum"] },
  { id: "dsa.two_pointers", label: "Two pointers", group: "dsa", cues: ["two pointers?", "3sum", "three sum", "container with most water", "trapping rain ?water", "palindrom\\w*"] },
  { id: "dsa.sliding_window", label: "Sliding window", group: "dsa", cues: ["sliding window", "longest substring", "minimum window", "subarray of size k", "at most k distinct"] },
  { id: "dsa.binary_search", label: "Binary search", group: "dsa", cues: ["binary search", "rotated sorted array", "search in a sorted", "koko", "median of two sorted", "lower bound", "upper bound"] },
  { id: "dsa.bfs_dfs", label: "BFS / DFS", group: "dsa", cues: ["bfs", "dfs", "breadth[- ]first", "depth[- ]first", "number of islands", "flood fill", "rotting oranges", "word ladder"] },
  { id: "dsa.graphs", label: "Graphs (topo sort, shortest paths, union-find)", group: "dsa", cues: ["graph", "topological", "dijkstra", "bellman", "union[- ]find", "disjoint set", "course schedule", "shortest path", "minimum spanning", "cycle detection"] },
  { id: "dsa.heaps", label: "Heaps / priority queues", group: "dsa", cues: ["heap", "priority queue", "top k", "k(th)? largest", "k closest", "merge k sorted", "median from (a )?data stream"] },
  { id: "dsa.dp", label: "Dynamic programming", group: "dsa", cues: ["dynamic programming", "\\bdp\\b", "memoi[sz]", "knapsack", "longest common subsequence", "edit distance", "coin change", "longest increasing subsequence", "house robber", "climbing stairs"] },
  { id: "dsa.greedy", label: "Greedy", group: "dsa", cues: ["greedy", "jump game", "gas station", "activity selection"] },
  { id: "dsa.backtracking", label: "Backtracking", group: "dsa", cues: ["backtrack\\w*", "permutations?", "combinations?", "subsets", "n[- ]queens", "sudoku", "word search"] },
  { id: "dsa.tries", label: "Tries", group: "dsa", cues: ["tries", "\\btrie\\b", "prefix tree", "autocomplete", "word dictionary"] },
  { id: "dsa.intervals", label: "Intervals", group: "dsa", cues: ["intervals?", "meeting rooms?", "merge overlapping", "insert interval"] },
  { id: "dsa.linked_lists", label: "Linked lists", group: "dsa", cues: ["linked list", "reverse (a |the )?list", "lru cache", "detect (a )?cycle"] },
  { id: "dsa.trees", label: "Trees / BST", group: "dsa", cues: ["binary tree", "\\bbst\\b", "binary search tree", "lowest common ancestor", "\\blca\\b", "level order", "inorder", "preorder", "postorder", "serialize"] },
  { id: "dsa.stacks_monotonic", label: "Stacks / monotonic stack", group: "dsa", cues: ["\\bstack\\b", "monotonic", "next greater", "valid parenthes\\w*", "daily temperatures", "largest rectangle"] },
  { id: "dsa.bit_manipulation", label: "Bit manipulation", group: "dsa", cues: ["bit manipulation", "bitwise", "\\bxor\\b", "single number", "counting bits"] },

  // ── low-level design ──
  { id: "lld.oop", label: "OOP fundamentals", group: "lld", cues: ["\\boop\\b", "object[- ]oriented", "inheritance", "polymorphism", "encapsulation", "abstraction"] },
  { id: "lld.solid", label: "SOLID principles", group: "lld", cues: ["\\bsolid\\b(?= principles?)", "single responsibility", "open[- /]closed", "liskov", "dependency inversion", "interface segregation"] },
  { id: "lld.design_patterns", label: "Design patterns", group: "lld", cues: ["design patterns?", "singleton", "factory", "observer", "strategy pattern", "builder pattern", "decorator", "adapter pattern"] },
  { id: "lld.modeling", label: "Class / entity modeling", group: "lld", cues: ["low[- ]level design", "\\blld\\b", "class diagram", "\\buml\\b", "design (a |an )?(parking lot|elevator|vending machine|library|splitwise|snake and ladder|tic[- ]tac[- ]toe|chess|atm)"] },
  { id: "lld.api_design", label: "API design", group: "lld", cues: ["api design", "design (a |an |the )?(rest )?apis?", "rest(ful)? api", "endpoints?", "graphql", "grpc", "idempoten\\w* api"] },

  // ── machine coding (working, extensible code in 60–120 min) ──
  { id: "machine_coding.working_code", label: "Working, runnable code under time", group: "machine_coding", cues: ["machine coding", "build (a |an )?(working|runnable)", "in-memory"] },
  { id: "machine_coding.extensibility", label: "Extensible structure (new requirements mid-round)", group: "machine_coding", cues: ["extensib\\w*", "extend (it|the design)", "new requirement"] },
  { id: "machine_coding.testing", label: "Tests and edge cases", group: "machine_coding", cues: ["unit tests?", "test cases", "edge cases"] },

  // ── high-level design building blocks ──
  { id: "hld.estimation", label: "Back-of-envelope estimation", group: "hld", cues: ["back[- ]of[- ](the[- ])?envelope", "capacity estimat\\w*", "\\bqps\\b"] },
  { id: "hld.caching", label: "Caching", group: "hld", cues: ["cach\\w*", "\\bcdn\\b", "redis", "memcached", "cache invalidation", "write[- ]through", "write[- ]back"] },
  { id: "hld.queues", label: "Queues / streams / async processing", group: "hld", cues: ["message queues?", "kafka", "rabbitmq", "\\bsqs\\b", "pub[- /]?sub", "event[- ]driven", "stream processing"] },
  { id: "hld.sharding", label: "Partitioning / sharding", group: "hld", cues: ["shard\\w*", "partition\\w*", "consistent hashing"] },
  { id: "hld.replication", label: "Replication", group: "hld", cues: ["replicat\\w*", "leader[- ]follower", "master[- ]slave", "read replicas?"] },
  { id: "hld.consistency", label: "Consistency & CAP", group: "hld", cues: ["consistency", "\\bcap theorem\\b", "eventual(ly)? consisten\\w*", "quorum", "consensus", "raft", "paxos"] },
  { id: "hld.rate_limiting", label: "Rate limiting", group: "hld", cues: ["rate[- ]limit\\w*", "token bucket", "leaky bucket", "throttl\\w*"] },
  { id: "hld.load_balancing", label: "Load balancing", group: "hld", cues: ["load[- ]balanc\\w*", "reverse proxy"] },
  { id: "hld.storage_choice", label: "Choosing storage (SQL vs NoSQL, blob, search)", group: "hld", cues: ["sql vs nosql", "which database", "blob storage", "object storage", "\\bs3\\b"] },
  { id: "hld.search", label: "Search & indexing systems", group: "hld", cues: ["elasticsearch", "inverted index", "search engine", "typeahead"] },
  { id: "hld.idempotency", label: "Idempotency, retries, exactly-once", group: "hld", cues: ["idempoten\\w*", "exactly[- ]once", "at[- ]least[- ]once", "retries", "dedup\\w*"] },
  { id: "hld.observability", label: "Observability & reliability", group: "hld", cues: ["observability", "monitoring", "alerting", "\\bslos?\\b", "\\bslis?\\b", "tracing"] },
  { id: "hld.classic_systems", label: "Classic designs (URL shortener, feed, chat, payments…)", group: "hld", cues: ["url shortener", "tiny ?url", "news feed", "chat (app|system|service)", "whatsapp", "notification (system|service)", "ride[- ]hailing", "uber", "design (a |an )?(twitter|instagram|youtube|netflix|dropbox)"] },

  // ── concurrency ──
  { id: "concurrency.threads_locks", label: "Threads, locks, race conditions", group: "concurrency", cues: ["thread[- ]safe", "threads?", "mutex", "locks?", "race conditions?", "deadlock", "semaphore", "producer[- ]consumer"] },
  { id: "concurrency.async", label: "Async / event loop / coroutines", group: "concurrency", cues: ["async", "await", "event loop", "goroutines?", "coroutines?", "promises?", "futures?", "channels?"] },
  { id: "concurrency.distributed_locks", label: "Distributed locks & coordination", group: "concurrency", cues: ["distributed lock", "leader election", "zookeeper", "etcd"] },

  // ── databases ──
  { id: "databases.sql", label: "SQL querying", group: "databases", cues: ["\\bsql\\b", "joins?", "group by", "window functions?", "subquer\\w*", "nth highest salary"] },
  { id: "databases.indexing", label: "Indexing & query plans", group: "databases", cues: ["index(es|ing)?", "b[- ]?tree", "query plan", "explain analy[sz]e", "slow quer\\w*"] },
  { id: "databases.transactions", label: "Transactions & isolation", group: "databases", cues: ["transactions?", "\\bacid\\b", "isolation levels?", "mvcc", "optimistic locking", "pessimistic locking"] },
  { id: "databases.modeling", label: "Schema / data modeling", group: "databases", cues: ["schema design", "data model\\w*", "normali[sz]ation", "er diagram"] },
  { id: "databases.nosql", label: "NoSQL stores", group: "databases", cues: ["nosql", "mongodb", "cassandra", "dynamodb", "key[- ]value store"] },

  // ── language / framework depth ──
  { id: "language.java", label: "Java / JVM / Spring", group: "language", cues: ["\\bjava\\b", "\\bjvm\\b", "garbage collect\\w*", "spring boot", "hashmap internals"] },
  { id: "language.go", label: "Go", group: "language", cues: ["golang", "goroutines?"] },
  { id: "language.python", label: "Python", group: "language", cues: ["python", "\\bgil\\b", "decorators?", "generators?"] },
  { id: "language.javascript", label: "JavaScript / Node.js", group: "language", cues: ["javascript", "node\\.?js", "closures?", "hoisting", "prototype", "this keyword"] },
  { id: "language.typescript", label: "TypeScript", group: "language", cues: ["typescript", "generics"] },
  { id: "language.cpp", label: "C / C++", group: "language", cues: ["c\\+\\+", "pointers?", "virtual functions?", "smart pointers?", "\\bstl\\b"] },
  { id: "language.rust", label: "Rust", group: "language", cues: ["\\brust\\b", "borrow checker", "ownership and borrowing", "lifetimes"] },
  { id: "language.kotlin", label: "Kotlin", group: "language", cues: ["kotlin"] },
  { id: "language.csharp", label: "C# / .NET", group: "language", cues: ["c#", "\\.net"] },
  { id: "language.frontend", label: "Frontend (DOM, React, browser, CSS)", group: "language", cues: ["react", "\\bdom\\b", "virtual dom", "css", "debounce", "throttle", "event delegation", "browser rendering", "web vitals"] },
  { id: "language.mobile", label: "Mobile (iOS / Android / Flutter)", group: "language", cues: ["android", "\\bios\\b", "swift", "flutter", "jetpack", "activity lifecycle"] },

  // ── AI / ML ──
  { id: "ai_ml.ml_fundamentals", label: "ML fundamentals", group: "ai_ml", cues: ["machine learning", "overfitting", "bias[- ]variance", "regulari[sz]ation", "gradient descent", "precision", "recall", "\\bauc\\b"] },
  { id: "ai_ml.llm_apps", label: "LLM applications & prompting", group: "ai_ml", cues: ["\\bllms?\\b", "prompt\\w*", "fine[- ]tun\\w*", "agents?", "tool (use|calling)", "hallucinat\\w*"] },
  { id: "ai_ml.rag", label: "Retrieval (RAG, embeddings, vector search)", group: "ai_ml", cues: ["\\brag\\b", "retrieval", "embeddings?", "vector (db|database|search|store)"] },
  { id: "ai_ml.evals", label: "Evals & quality measurement", group: "ai_ml", cues: ["evals?", "evaluation", "benchmarks?", "a/b test\\w*"] },
  { id: "ai_ml.ml_system_design", label: "ML / AI system design", group: "ai_ml", cues: ["recommendation system", "ranking system", "ml system design", "feature store", "model serving", "inference (latency|cost)"] },

  // ── behavioral themes ──
  { id: "behavioral.ownership", label: "Ownership & impact", group: "behavioral", cues: ["ownership", "owned", "end[- ]to[- ]end", "impact", "proudest"] },
  { id: "behavioral.conflict", label: "Conflict & disagreement", group: "behavioral", cues: ["conflict", "disagree\\w*", "difficult (coworker|colleague|stakeholder)", "pushback"] },
  { id: "behavioral.failure", label: "Failure & learning", group: "behavioral", cues: ["failure", "failed", "mistake", "went wrong", "learn(ed|t) from"] },
  { id: "behavioral.leadership", label: "Leadership & mentoring", group: "behavioral", cues: ["leadership", "mentor\\w*", "led (a|the) team", "influence without authority", "leadership principles"] },
  { id: "behavioral.ambiguity", label: "Ambiguity & prioritisation", group: "behavioral", cues: ["ambigu\\w*", "prioriti[sz]\\w*", "tight deadline", "trade[- ]offs?"] },
  { id: "behavioral.motivation", label: "Motivation & why this company", group: "behavioral", cues: ["why (do you want|this company|us|join)", "tell me about yourself", "career goals?", "why are you leaving"] },

  // ── domain ──
  { id: "domain.payments", label: "Payments / fintech", group: "domain", cues: ["payments?", "ledger", "double[- ]entry", "reconciliation", "upi", "wallet"] },
  { id: "domain.devops_cloud", label: "Cloud, containers, CI/CD", group: "domain", cues: ["kubernetes", "k8s", "docker", "terraform", "ci/cd", "\\baws\\b", "\\bgcp\\b", "azure", "helm"] },
  { id: "domain.linux_networking", label: "Linux, networking & troubleshooting", group: "domain", cues: ["linux", "\\btcp\\b", "\\bdns\\b", "\\bhttp\\b", "what happens when you type", "troubleshoot\\w*", "syscalls?"] },
  { id: "domain.data_pipelines", label: "Data pipelines & warehousing", group: "domain", cues: ["\\betl\\b", "\\belt\\b", "spark", "airflow", "data warehouse", "dbt", "batch (vs|and) stream\\w*"] },
  { id: "domain.analytics", label: "Analytics, metrics & experimentation", group: "domain", cues: ["metrics?", "\\bkpis?\\b", "dashboards?", "funnel", "cohort", "retention", "experiment\\w*", "statistic\\w*"] },
];

export const TOPIC_BY_ID: ReadonlyMap<string, InterviewTopic> = new Map(INTERVIEW_TOPICS.map((t) => [t.id, t]));

/** true when `id` names a topic in the taxonomy. */
export function isTopicId(id: string): boolean {
  return TOPIC_BY_ID.has(id);
}

const COMPILED: ReadonlyArray<readonly [string, RegExp]> = INTERVIEW_TOPICS.filter((t) => t.cues?.length).map(
  (t) => [t.id, new RegExp(`(?<![\\w])(?:${t.cues!.join("|")})(?![\\w])`, "i")] as const,
);

/** Topic ids a piece of free text (a question, a round's notes) mentions, taxonomy order. */
export function topicsInText(text: string | null | undefined): string[] {
  const t = (text ?? "").trim();
  if (!t) return [];
  return COMPILED.filter(([, re]) => re.test(t)).map(([id]) => id);
}

/**
 * Canonical skill ids (`extractSkills`, normalize/skills.ts) → the topics a loop for a job
 * asking for them is likely to probe. A JD listing Kafka gets queue questions in design
 * rounds; one listing Postgres gets indexing / transactions.
 */
const SKILL_TOPICS: Readonly<Record<string, readonly string[]>> = {
  java: ["language.java", "concurrency.threads_locks"],
  kotlin: ["language.kotlin"],
  go: ["language.go", "concurrency.async"],
  scala: ["language.java"],
  rust: ["language.rust", "concurrency.threads_locks"],
  csharp: ["language.csharp"],
  python: ["language.python"],
  typescript: ["language.typescript"],
  javascript: ["language.javascript", "concurrency.async"],
  php: [],
  ruby: [],
  cpp: ["language.cpp", "concurrency.threads_locks"],
  c: ["language.cpp"],
  react: ["language.frontend"],
  nextjs: ["language.frontend"],
  vue: ["language.frontend"],
  nuxt: ["language.frontend"],
  angular: ["language.frontend"],
  svelte: ["language.frontend"],
  css: ["language.frontend"],
  html: ["language.frontend"],
  sass: ["language.frontend"],
  jest: ["machine_coding.testing"],
  cypress: ["machine_coding.testing"],
  playwright: ["machine_coding.testing"],
  swift: ["language.mobile"],
  swiftui: ["language.mobile"],
  objective_c: ["language.mobile"],
  dart: ["language.mobile"],
  sql: ["databases.sql"],
  postgres: ["databases.sql", "databases.indexing", "databases.transactions"],
  mysql: ["databases.sql", "databases.indexing", "databases.transactions"],
  mongodb: ["databases.nosql", "databases.modeling"],
  cassandra: ["databases.nosql", "hld.sharding"],
  redis: ["hld.caching"],
  elasticsearch: ["hld.search"],
  kafka: ["hld.queues", "hld.idempotency"],
  rabbitmq: ["hld.queues"],
  grpc: ["lld.api_design"],
  graphql: ["lld.api_design"],
  rest: ["lld.api_design"],
  microservices: ["hld.queues", "hld.idempotency", "lld.api_design"],
  distributed_systems: ["hld.consistency", "hld.replication", "hld.sharding"],
  docker: ["domain.devops_cloud"],
  kubernetes: ["domain.devops_cloud"],
  terraform: ["domain.devops_cloud"],
  ci_cd: ["domain.devops_cloud"],
  aws: ["domain.devops_cloud"],
  gcp: ["domain.devops_cloud"],
  azure: ["domain.devops_cloud"],
  spark: ["domain.data_pipelines"],
  airflow: ["domain.data_pipelines"],
  dbt: ["domain.data_pipelines", "databases.sql"],
  pandas: ["language.python", "domain.analytics"],
  numpy: ["language.python"],
  statistics: ["domain.analytics"],
  ab_testing: ["domain.analytics", "ai_ml.evals"],
  tableau: ["domain.analytics"],
  power_bi: ["domain.analytics"],
  looker: ["domain.analytics"],
  excel: ["domain.analytics"],
  r: ["domain.analytics"],
  sas: ["domain.analytics"],
  ml: ["ai_ml.ml_fundamentals", "ai_ml.llm_apps"],
  fintech_domain: ["domain.payments"],
};

/** Topic ids for a job's canonical skills (deduped, in first-seen order). Unknown skills add nothing. */
export function topicsForSkills(skills: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of skills) for (const t of SKILL_TOPICS[s.toLowerCase()] ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

/**
 * What a round type is known to cover — the default topic list the prior attaches, and what
 * a prep plan falls back to when nothing better is known. The archetype shifts the coding
 * and design rounds (a frontend machine-coding round builds UI; an SRE "deep dive" is Linux).
 */
export function topicsForRound(type: RoundType, archetype: RoleArchetype | null = null): string[] {
  const frontend = archetype === "frontend";
  const mobile = archetype === "mobile";
  const data = archetype === "data_ml" || archetype === "data_analytics";
  const ops = archetype === "infra_devops" || archetype === "sre" || archetype === "platform";
  switch (type) {
    case "online_assessment":
      return archetype === "data_analytics"
        ? ["databases.sql", "domain.analytics"]
        : ["dsa.arrays_hashing", "dsa.two_pointers", "dsa.binary_search", "dsa.dp", "dsa.graphs"];
    case "dsa":
      return ["dsa.arrays_hashing", "dsa.sliding_window", "dsa.trees", "dsa.bfs_dfs", "dsa.graphs", "dsa.heaps", "dsa.dp"];
    case "machine_coding":
      return frontend
        ? ["language.frontend", "machine_coding.working_code", "machine_coding.extensibility"]
        : mobile
          ? ["language.mobile", "machine_coding.working_code", "machine_coding.extensibility"]
          : ["machine_coding.working_code", "machine_coding.extensibility", "machine_coding.testing", "lld.oop", "lld.design_patterns"];
    case "lld":
      return ["lld.oop", "lld.solid", "lld.design_patterns", "lld.modeling", "concurrency.threads_locks"];
    case "system_design":
      return data
        ? ["domain.data_pipelines", "hld.queues", "hld.storage_choice", "ai_ml.ml_system_design"]
        : frontend
          ? ["language.frontend", "hld.caching", "lld.api_design", "hld.observability"]
          : ["hld.estimation", "hld.caching", "hld.queues", "hld.sharding", "hld.consistency", "hld.rate_limiting", "hld.storage_choice"];
    case "ai_system_design":
      return ["ai_ml.ml_system_design", "ai_ml.rag", "ai_ml.llm_apps", "ai_ml.evals"];
    case "ai_assisted_coding":
      return ["ai_ml.llm_apps", "machine_coding.working_code", "machine_coding.testing"];
    case "take_home":
      return archetype === "data_analytics" ? ["databases.sql", "domain.analytics"] : ["machine_coding.working_code", "machine_coding.testing", "lld.api_design"];
    case "pair_programming":
      return ["machine_coding.working_code", "machine_coding.testing"];
    case "domain_deep_dive":
      return ops
        ? ["domain.linux_networking", "domain.devops_cloud", "hld.observability"]
        : data
          ? archetype === "data_analytics"
            ? ["databases.sql", "domain.analytics"]
            : ["ai_ml.ml_fundamentals", "domain.data_pipelines"]
          : ["databases.transactions", "databases.indexing", "concurrency.threads_locks"];
    case "project_deep_dive":
    case "resume_walkthrough":
      return ["behavioral.ownership", "hld.storage_choice", "hld.observability"];
    case "behavioral":
    case "bar_raiser":
      return ["behavioral.ownership", "behavioral.conflict", "behavioral.failure", "behavioral.ambiguity", "behavioral.leadership"];
    case "hiring_manager":
      return ["behavioral.ownership", "behavioral.ambiguity", "behavioral.motivation"];
    case "founder_cto":
      return ["behavioral.motivation", "behavioral.ownership", "behavioral.ambiguity"];
    case "recruiter_screen":
    case "hr_offer":
      return ["behavioral.motivation"];
    case "presentation":
      return ["behavioral.ownership"];
    default:
      return [];
  }
}
