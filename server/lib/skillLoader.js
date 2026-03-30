const fs = require('fs').promises;
const fsSync = require('fs');
const path = require('path');
const yaml = require('js-yaml');

// Global skill registry map: userId -> Map<skillName, skillMeta>
const skillRegistry = new Map();

/**
 * Recursively find all SKILL.md files within a root directory, up to a certain depth.
 */
async function findSkillFiles(dir, maxDepth = 3, currentDepth = 0) {
  if (currentDepth > maxDepth) return [];

  let results = [];
  try {
    const list = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of list) {
      const fullPath = path.resolve(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        results = results.concat(await findSkillFiles(fullPath, maxDepth, currentDepth + 1));
      } else if (entry.name === 'SKILL.md') {
        results.push(fullPath);
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`[SkillLoader] Error scanning directory ${dir}:`, err.message);
    }
  }
  return results;
}

async function loadSkills() {
  const usersPath = path.resolve(__dirname, '../users');
  const globalSkillsPath = path.resolve(__dirname, '../skills');
  skillRegistry.clear();

  try {
    // 1. Find all global skills
    console.log(`[SkillLoader] Scanning for global skills in ${globalSkillsPath}...`);
    let globalSkillPaths = [];
    try {
      globalSkillPaths = await findSkillFiles(globalSkillsPath);
    } catch (err) {
      console.warn(`[SkillLoader] Could not scan global skills: ${err.message}`);
    }

    // 2. Scan and build registry per user
    if (!fsSync.existsSync(usersPath)) {
      console.log(`[SkillLoader] Users directory ${usersPath} does not exist. Skipping user skill scan.`);
      return skillRegistry;
    }

    console.log(`[SkillLoader] Scanning for users in ${usersPath}...`);
    const usersList = await fs.readdir(usersPath, { withFileTypes: true });

    for (const userDir of usersList) {
      if (!userDir.isDirectory()) continue;

      const userId = userDir.name;
      const userSkillsPath = path.join(usersPath, userId, 'skills');
      const userSkillsMap = new Map();

      let userSkillPaths = [];
      try {
        userSkillPaths = await findSkillFiles(userSkillsPath);
      } catch (err) {
        console.warn(`[SkillLoader] Could not scan user skills for ${userId}: ${err.message}`);
      }

      // Combine global skills + user specific skills
      const allSkillPathsForUser = [...globalSkillPaths, ...userSkillPaths];

      for (const skillMdPath of allSkillPathsForUser) {
        try {
          const skillData = await fs.readFile(skillMdPath, 'utf8');
          const match = skillData.match(/^---\n([\s\S]+?)\n---/);

          if (match) {
            try {
              const frontmatter = yaml.load(match[1]);
              const skillDir = path.dirname(skillMdPath);

              // Standardize naming (prefer frontmatter name, fallback to directory name)
              const skillName = frontmatter.name || path.basename(skillDir);

              userSkillsMap.set(skillName, {
                ...frontmatter,
                name: skillName, // ensure name is explicitly set
                modulePath: skillDir
              });

              const isGlobal = skillMdPath.includes(globalSkillsPath);
              console.log(`[SkillLoader] Loaded ${isGlobal ? 'global' : 'local'} skill '${skillName}' for user ${userId}`);
            } catch (parseErr) {
              console.warn(`[SkillLoader] YAML parse error in ${skillMdPath}: ${parseErr.message}`);
            }
          }
        } catch (err) {
          console.warn(`[SkillLoader] Error reading ${skillMdPath}: ${err.message}`);
        }
      }

      skillRegistry.set(userId, userSkillsMap);
    }

  } catch (error) {
    console.error('[SkillLoader] Fatal error during user skill loading:', error);
  }

  return skillRegistry;
}

function getSkills(userId) {
  return skillRegistry.get(userId) || new Map();
}

function getSkillDefinitions(userId) {
  const userSkillsMap = getSkills(userId);
  return Array.from(userSkillsMap.values());
}

module.exports = {
  loadSkills,
  getSkills,
  getSkillDefinitions,
  skillRegistry
};
