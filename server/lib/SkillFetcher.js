const axios = require('axios');
const tar = require('tar-stream');
const zlib = require('zlib');

/**
 * Fetches skill files from various sources and returns a map of { path: content }
 */
class SkillFetcher {
    /**
     * @param {string} source github:owner/repo, https://..., etc.
     * @returns {Promise<{ files: Map<string, string>, overrideName: string|null }>}
     */
    static async fetch(source) {
        let overrideName = null;

        // Extract override name from flags
        const nameMatch = source.match(/--(?:skill|name)\s+([^\s]+)/);
        if (nameMatch) {
            overrideName = nameMatch[1];
            // Clean source from flags for further processing
            source = source.replace(/--(?:skill|name)\s+[^\s]+/, '').trim();
        }

        // Handle CLI commands if pasted
        // Handle CLI commands: npx clawhub@latest install skill-name
        if (source.includes('clawhub') && source.includes('install')) {
            const match = source.match(/install\s+([a-zA-Z0-9\-_@/]+)/);
            if (match) {
                const skillName = match[1];
                const cleanName = skillName.split('@')[0];
                const files = await this.smartFetchClawhub(cleanName);
                return { files, overrideName };
            }
        }

        if (source.includes('skills') && source.includes('add')) {
            const urlMatch = source.match(/https?:\/\/[^\s]+/);
            if (urlMatch) {
                const url = urlMatch[0];
                if (url.includes('github.com')) {
                    const repoPath = url.replace('https://github.com/', '').replace(/\/$/, '');
                    const parts = repoPath.split('/');
                    const owner = parts[0];
                    const repo = parts[1];
                    // Use --skill flag as subdirectory if URL has no subpath
                    const subpath = parts.slice(2).join('/') || overrideName || '';
                    const files = await this.fetchFromGithubContents(owner, repo, subpath);
                    return { files, overrideName };
                }
                const files = await this.fetchFromUrl(url);
                return { files, overrideName };
            }
        }

        // Handle clawhub.ai URL format: https://clawhub.ai/{author}/{skill-name}
        const clawhubUrlMatch = source.match(/https?:\/\/clawhub\.ai\/([^/]+)\/([^/\s]+)/);
        if (clawhubUrlMatch) {
            const author = clawhubUrlMatch[1];
            const skillName = clawhubUrlMatch[2];
            console.log(`[SkillFetcher] Detected clawhub.ai URL: ${author}/${skillName}`);
            const files = await this.smartFetchClawhub(`${author}/${skillName}`);
            return { files, overrideName };
        }

        // Handle skills.sh URL format:
        //   3-segment: https://skills.sh/{owner}/{repo}/{skill-name} → fetch subdirectory
        //   2-segment: https://skills.sh/{owner}/{repo} → fetch whole repo root
        if (source.includes('skills.sh/')) {
            // Try 3-segment match first (most common)
            const threeSegMatch = source.match(/https?:\/\/skills\.sh\/([^/]+)\/([^/]+)\/([^/\s]+)/);
            if (threeSegMatch) {
                const owner = threeSegMatch[1];
                const repo = threeSegMatch[2];
                const skillName = threeSegMatch[3];
                console.log(`[SkillFetcher] Detected skills.sh skill URL: ${owner}/${repo}/${skillName}`);
                const files = await this.fetchFromGithubContents(owner, repo, skillName);
                return { files, overrideName: overrideName || skillName };
            }

            // Fallback: 2-segment match (whole repo)
            const twoSegMatch = source.match(/https?:\/\/skills\.sh\/([^/]+)\/([^/\s]+)/);
            if (twoSegMatch) {
                const owner = twoSegMatch[1];
                const repo = twoSegMatch[2];
                console.log(`[SkillFetcher] Detected skills.sh repo URL: ${owner}/${repo}`);
                const files = await this.fetchFromGithubContents(owner, repo, '');
                return { files, overrideName: overrideName || repo };
            }
        }

        if (source.includes('github.com') && source.includes('/tree/')) {
            // Pattern: https://github.com/owner/repo/tree/ref/subpath
            const match = source.match(/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)/);
            if (match) {
                const [_, owner, repo, ref, subpath] = match;
                console.log(`[SkillFetcher] Detected GitHub tree URL: ${owner}/${repo} @ ${ref}, path: ${subpath}`);
                const files = await this.fetchFromGithub(`${owner}/${repo}/${subpath}`, ref);
                return { files, overrideName };
            }
        }

        if (source.startsWith('github:')) {
            const files = await this.fetchFromGithub(source.replace('github:', ''));
            return { files, overrideName };
        } else if (source.startsWith('npm:')) {
            const pkg = source.replace('npm:', '');
            if (pkg.startsWith('clawhub-')) {
                const files = await this.smartFetchClawhub(pkg.replace('clawhub-', ''));
                return { files, overrideName };
            }
            const files = await this.fetchFromNpm(pkg);
            return { files, overrideName };
        } else if (source.startsWith('http')) {
            // Fallback for simple GitHub repo links without /tree/
            if (source.includes('github.com')) {
                const pathParts = source.replace(/https?:\/\/github\.com\//, '').split('/');
                if (pathParts.length >= 2) {
                    const owner = pathParts[0];
                    const repo = pathParts[1];
                    const subpath = pathParts.slice(2).join('/');
                    const files = await this.fetchFromGithub(`${owner}/${repo}/${subpath}`);
                    return { files, overrideName };
                }
            }
            const files = await this.fetchFromUrl(source);
            return { files, overrideName };
        }
        throw new Error(`Unsupported skill source: ${source}`);
    }

    /**
     * Orchestrates Clawhub skill fetching:
     * STRICT: Only check the GitHub (openclaw/skills monorepo)
     */
    static async smartFetchClawhub(skillName) {
        console.log(`[SkillFetcher] Fetching Clawhub skill strictly from GitHub: ${skillName}`);

        // Only return from GitHub discovery
        return await this.fetchFromOpenClawSkills(skillName);
    }

    static async fetchFromNpm(packageName) {
        console.log(`[SkillFetcher] Fetching metadata from NPM for: ${packageName}`);
        try {
            const regUrl = `https://registry.npmjs.org/${packageName}`;
            const { data } = await axios.get(regUrl);
            const latest = data['dist-tags'].latest;
            const tarballUrl = data.versions[latest].dist.tarball;

            console.log(`[SkillFetcher] Latest version ${latest} tarball: ${tarballUrl}`);
            const response = await axios.get(tarballUrl, { responseType: 'arraybuffer' });
            return this.extractTarball(response.data, '', true); // Use isNpm flag
        } catch (err) {
            throw new Error(`Failed to fetch from NPM: ${err.message}`);
        }
    }

    static async fetchFromOpenClawSkills(skillName) {
        console.log(`[SkillFetcher] Searching openclaw/skills repo for: ${skillName}`);

        // If skillName is author/name, we can try direct fetch first
        if (skillName.includes('/')) {
            const path = `skills/${skillName}`;
            console.log(`[SkillFetcher] Attempting direct path fetch for: ${path}`);
            try {
                return await this.fetchFromGithubContents('openclaw', 'skills', path);
            } catch (err) {
                console.log(`[SkillFetcher] Direct fetch failed, trying lowercase fallback...`);
                try {
                    return await this.fetchFromGithubContents('openclaw', 'skills', path.toLowerCase());
                } catch (lowerErr) {
                    console.log(`[SkillFetcher] Lowercase direct fetch failed, falling back to discovery: ${lowerErr.message}`);
                }
            }
        }

        try {
            // 1. Get the recursive tree for the skills repo
            // Note: This API is truncated for large repos, but we try it as a fallback
            const headers = {};
            if (process.env.GITHUB_TOKEN) {
                headers['Authorization'] = `token ${process.env.GITHUB_TOKEN}`;
            }
            const { data } = await axios.get(treeUrl, { headers });

            // 2. Look for a directory that matches the skill name under the 'skills/' folder
            // Match formats: 'skills/[name]' or 'skills/[author]/[name]'
            // Use case-insensitive matching and handle potential truncation issues
            const skillNameLower = skillName.toLowerCase();
            const match = data.tree.find(item => {
                if (item.type !== 'tree') return false;
                if (!item.path.startsWith('skills/')) return false;

                const pathLower = item.path.toLowerCase();
                return pathLower === `skills/${skillNameLower}` ||
                    pathLower.endsWith(`/${skillNameLower}`);
            });

            if (!match) {
                if (data.truncated) {
                    console.warn(`[SkillFetcher] Warning: GitHub tree for openclaw/skills is truncated.`);
                    throw new Error(`Skill "${skillName}" not found in the initial discovery tree. Since this is a massive repo, please try providing the author name: "npx clawhub install author/${skillName}"`);
                }
                throw new Error(`Skill "${skillName}" not found in openclaw/skills repository.`);
            }

            console.log(`[SkillFetcher] Found skill via discovery at: ${match.path}`);
            return await this.fetchFromGithubContents('openclaw', 'skills', match.path);
        } catch (err) {
            console.error(`[SkillFetcher] GitHub discovery failed for ${skillName}: ${err.message}`);
            throw err;
        }
    }

    /**
     * Surgically fetches files from a GitHub directory using the Contents API.
     * Essential for massive monorepos where tarballing is too expensive.
     */
    static async fetchFromGithubContents(owner, repo, path, ref = 'main') {
        const headers = {};
        if (process.env.GITHUB_TOKEN) {
            headers['Authorization'] = `token ${process.env.GITHUB_TOKEN}`;
        }

        // Try the direct path first, then common fallbacks
        const pathsToTry = [path];
        if (path && !path.includes('/')) {
            // Monorepo layout: skills nested under 'skills/' directory
            pathsToTry.push(`skills/${path}`);
            // Standalone repo: SKILL.md is at the repo root
            pathsToTry.push('');
        }

        const refsToTry = Array.from(new Set([ref, 'master'].filter(Boolean)));
        let lastError = null;

        for (const tryRef of refsToTry) {
            for (const tryPath of pathsToTry) {
                const url = `https://api.github.com/repos/${owner}/${repo}/contents/${tryPath}?ref=${tryRef}`;
                console.log(`[SkillFetcher] Fetching contents from: ${url}`);

                try {
                    const { data } = await axios.get(url, { headers });
                    if (!Array.isArray(data)) {
                        throw new Error(`Path ${tryPath} is not a directory.`);
                    }
                    return await this._downloadContentsFiles(data, owner, repo, tryPath, tryRef, headers);
                } catch (err) {
                    const status = err.response?.status;
                    if (status === 404) {
                        console.log(`[SkillFetcher] Path "${tryPath}" not found on ref "${tryRef}" (404), trying fallback...`);
                        lastError = err;
                        continue;
                    }
                    throw err;
                }
            }
        }

        throw lastError || new Error(`Could not fetch skill files for ${owner}/${repo}`);
    }

    /**
     * Downloads files from a GitHub Contents API response in parallel.
     */
    static async _downloadContentsFiles(data, owner, repo, path, ref, headers) {

        const files = new Map();
        const promises = data.map(async (item) => {
            if (item.type === 'file') {
                console.log(`[SkillFetcher] Downloading file: ${item.name}`);
                const fileRes = await axios.get(item.download_url, { responseType: 'text', headers });
                files.set(item.name, fileRes.data);
            } else if (item.type === 'dir') {
                // Recursively fetch subdirectories
                const subFiles = await this.fetchFromGithubContents(owner, repo, `${path}/${item.name}`, ref);
                for (const [subPath, content] of subFiles) {
                    files.set(`${item.name}/${subPath}`, content);
                }
            }
        });

        await Promise.all(promises);
        return files;
    }

    static async fetchFromGithub(repoPath, ref = 'main') {
        const parts = repoPath.split('/');
        const owner = parts[0];
        const repo = parts[1];
        const subfolder = parts.slice(2).join('/');

        // Proactively use the contents API (parallelized) instead of tarballing
        // for better performance and avoiding large archive overhead.
        return await this.fetchFromGithubContents(owner, repo, subfolder, ref);
    }

    static async fetchFromUrl(url) {
        console.log(`[SkillFetcher] Fetching direct URL: ${url}`);
        const response = await axios.get(url, { responseType: 'arraybuffer' });

        if (url.endsWith('.tar.gz') || url.endsWith('.tar')) {
            return this.extractTarball(response.data);
        }

        throw new Error('Direct URL must be a .tar.gz bundle for now.');
    }

    /**
     * Extracts files from a gzipped or raw tarball
     * @param {Buffer} buffer 
     * @param {string} filterPath If provided, only extract files within this subpath
     * @param {boolean} isNpm If true, assumes npm's 'package/' root folder
     */
    static async extractTarball(buffer, filterPath = '', isNpm = false) {
        const rawEntries = [];

        // 1. First pass: Collect all entries and their buffers
        await new Promise((resolve, reject) => {
            const extract = tar.extract();
            extract.on('entry', (header, stream, next) => {
                const chunks = [];
                stream.on('data', chunk => chunks.push(chunk));
                stream.on('end', () => {
                    if (header.type === 'file' || header.type === 'link') {
                        rawEntries.push({
                            name: header.name,
                            content: Buffer.concat(chunks).toString('utf-8')
                        });
                    }
                    next();
                });
                stream.resume();
            });
            extract.on('finish', resolve);
            extract.on('error', reject);

            const isGzipped = buffer[0] === 0x1f && buffer[1] === 0x8b;
            if (isGzipped) {
                const gunzip = zlib.createGunzip();
                streamInto(buffer, gunzip).pipe(extract);
            } else {
                streamInto(buffer).pipe(extract);
            }
        });

        // 2. Intelligence: Detect common root directory
        // GitHub/NPM tarballs always have a root (owner-repo-sha/ or package/)
        // Some direct URL tarballs might be flat.
        let commonRoot = "";
        if (rawEntries.length > 0) {
            const firstEntry = rawEntries[0].name;
            const segments = firstEntry.split('/');
            if (segments.length > 1) {
                const potentialRoot = segments[0];
                const allShareRoot = rawEntries.every(e => e.name.startsWith(potentialRoot + '/'));
                if (allShareRoot) {
                    commonRoot = potentialRoot + '/';
                }
            }
        }

        console.log(`[SkillFetcher] Common root detected: ${commonRoot || '(none)'}`);

        // 3. Second pass: Filter and normalize paths
        const files = new Map();
        for (const entry of rawEntries) {
            let cleanPath = entry.name;
            if (commonRoot && cleanPath.startsWith(commonRoot)) {
                cleanPath = cleanPath.substring(commonRoot.length);
            }

            if (!cleanPath) continue;

            let shouldExtract = !filterPath;
            let relativePath = cleanPath;

            if (filterPath) {
                if (cleanPath.startsWith(filterPath)) {
                    shouldExtract = true;
                    relativePath = cleanPath.replace(filterPath, '').replace(/^\//, '');
                } else if (cleanPath.includes(`/${filterPath}/`)) {
                    shouldExtract = true;
                    relativePath = cleanPath.split(`/${filterPath}/`)[1];
                }
            }

            if (shouldExtract && relativePath) {
                files.set(relativePath, entry.content);
            }
        }

        return files;
    }
}

function streamInto(buffer, target) {
    const Readable = require('stream').Readable;
    const s = new Readable();
    s.push(buffer);
    s.push(null);
    if (target) return s.pipe(target);
    return s;
}

module.exports = SkillFetcher;
