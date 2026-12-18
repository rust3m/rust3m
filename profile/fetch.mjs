// GitHub'daki herkese açık verileri profile/data/github.json dosyasına kaydeder.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN yok, veri çekilmedi.');
  process.exit(0);
}
const { username } = JSON.parse(await readFile(new URL('./config.json', import.meta.url), 'utf8'));

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors || !body.data?.user) throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body)}`);
  return body.data.user;
}

const user = await gql(`query($login:String!){ user(login:$login){
  createdAt followers{totalCount} pullRequests{totalCount} issues{totalCount}
  contributionsCollection{ contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount contributionLevel } } } }
}}`, { login: username });

const repos = [];
for (let after = null; ;) {
  const { repositories: page } = await gql(`query($login:String!,$after:String){ user(login:$login){
    repositories(first:100, after:$after, ownerAffiliations:OWNER, privacy:PUBLIC){
      pageInfo{hasNextPage endCursor}
      nodes{ isFork stargazerCount languages(first:20){ edges{ size node{name} } } }
    } } }`, { login: username, after });
  repos.push(...page.nodes);
  if (!page.pageInfo.hasNextPage) break;
  after = page.pageInfo.endCursor;
}

// contributionsCollection en fazla bir yıl kapsar; tüm yılları topla.
let commits = 0;
const now = new Date();
for (let y = new Date(user.createdAt).getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
  const end = new Date(Math.min(Date.UTC(y, 11, 31, 23, 59, 59), now.getTime()));
  const u = await gql(`query($login:String!,$from:DateTime!,$to:DateTime!){ user(login:$login){
    contributionsCollection(from:$from,to:$to){ totalCommitContributions } } }`,
    { login: username, from: `${y}-01-01T00:00:00Z`, to: end.toISOString() });
  commits += u.contributionsCollection.totalCommitContributions;
}

const languages = {};
for (const r of repos) if (!r.isFork) for (const e of r.languages.edges) languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;

const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const cal = user.contributionsCollection.contributionCalendar;
const data = {
  stats: {
    commits, prs: user.pullRequests.totalCount, issues: user.issues.totalCount,
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0), repos: repos.length, followers: user.followers.totalCount,
  },
  languages,
  totalContributions: cal.totalContributions,
  days: cal.weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel] })),
};
await mkdir(new URL('./data/', import.meta.url), { recursive: true });
await writeFile(new URL('./data/github.json', import.meta.url), JSON.stringify(data, null, 1));
console.log('Kaydedildi:', data.stats);
