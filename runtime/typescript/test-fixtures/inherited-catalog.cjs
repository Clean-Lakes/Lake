const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs/promises");
const { join } = require("node:path");

async function seedInheritedCatalog(f, capabilities, resourceIds) {
  const {store} = f.app, projectId = f.project.id;
  const adk = join(store.data,"adk"), path = join(adk,"sessions.sqlite");
  const storeID = "a".repeat(64), recoveryEpoch = "b".repeat(64);
  await fs.mkdir(adk,{recursive:true,mode:0o700});
  await fs.mkdir(join(f.home,"security"),{recursive:true,mode:0o700});
  await fs.writeFile(join(f.home,"security/control.json"),JSON.stringify({
    formatVersion:1,storeID,recoveryEpoch,gate:"open",storeReady:true,runtimeRoot:await fs.realpath(adk),
  }),{mode:0o600});
  const policy = {
    SchemaVersion:1,ProjectID:projectId,Mode:"legacy",Revision:1,Confirmed:true,StoreID:storeID,RecoveryEpoch:recoveryEpoch,
    ResourceIDs:resourceIds ?? store.catalog().resources.filter(r=>r.projectId===projectId&&!r.jumpServer).map(r=>r.id),
    Rules:capabilities.map(Capability=>({Capability,Effect:"allow"})),
  };
  const archived = {projectId,revision:1,mode:"legacy",readOnly:true,data:policy};
  store.put("legacyProjectPolicies",projectId,archived);
  const db = new DatabaseSync(path);
  try {
    await fs.chmod(path,0o600);
    db.exec(`
      CREATE TABLE security_schema_meta (id INTEGER, schema_version INTEGER,
        minimum_reader_version INTEGER, store_id TEXT, recovery_epoch TEXT, migration_state TEXT);
      CREATE TABLE security_project_policies (project_id TEXT PRIMARY KEY, revision INTEGER,
        store_id TEXT, recovery_epoch TEXT, mode TEXT, confirmed INTEGER, data TEXT);
      CREATE TABLE security_authority_events (project_id TEXT, object_id TEXT, kind TEXT, actor_id TEXT,
        action_id TEXT, store_id TEXT, recovery_epoch TEXT, before_revision INTEGER, after_revision INTEGER, result TEXT);
    `);
    db.prepare("INSERT INTO security_schema_meta VALUES(1,1,3,?,?,'ready')").run(storeID,recoveryEpoch);
    db.prepare("INSERT INTO security_project_policies VALUES(?,1,?,?,'legacy',1,?)")
      .run(projectId,storeID,recoveryEpoch,JSON.stringify(policy));
    db.prepare("INSERT INTO security_authority_events VALUES(?,?,'policy.put','host',?,?,?,0,1,?)")
      .run(projectId,projectId,`superagent-catalog:${projectId}:1`,storeID,recoveryEpoch,JSON.stringify(policy));
  } finally { db.close(); }
  return {archived,path};
}
module.exports = { seedInheritedCatalog };
