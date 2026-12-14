use crate::models::Project;
use reqwest::blocking::Client;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use std::{
    env,
    path::Path,
    sync::{Arc, Mutex},
};

pub trait ProjectRepository: Send + Sync {
    fn name(&self) -> &'static str;
    fn location(&self) -> String;
    fn list(&self) -> Result<Vec<Project>, String>;
    fn get(&self, id: &str) -> Result<Option<Project>, String>;
    fn save(&self, project: &Project) -> Result<(), String>;
    fn save_batch(&self, projects: &[Project]) -> Result<(), String>;
    fn delete(&self, id: &str) -> Result<bool, String>;
}

pub fn from_environment() -> Result<Arc<dyn ProjectRepository>, Box<dyn std::error::Error>> {
    let require_supabase = env::var("STREAMCRAFT_REQUIRE_SUPABASE")
        .map(|v| matches!(v.to_ascii_lowercase().as_str(), "true" | "1" | "yes"))
        .unwrap_or(false);
    let supabase_url = env::var("SUPABASE_URL")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let service_key = env::var("SUPABASE_SERVICE_ROLE_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty());
    match (supabase_url, service_key) {
        (Some(url), Some(key)) => Ok(Arc::new(SupabaseProjectRepository::new(url, key)?)),
        _ if require_supabase => Err(Box::new(std::io::Error::other(
            "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY when STREAMCRAFT_REQUIRE_SUPABASE=true.",
        ))),
        _ => Ok(Arc::new(SqliteProjectRepository::open()?)),
    }
}

pub struct SqliteProjectRepository {
    connection: Mutex<Connection>,
    path: String,
}

impl SqliteProjectRepository {
    fn open() -> Result<Self, Box<dyn std::error::Error>> {
        let path = env::var("STREAMCRAFT_DATABASE_PATH")
            .unwrap_or_else(|_| "data/streamcraft.sqlite3".into());
        if let Some(parent) = Path::new(&path).parent() {
            std::fs::create_dir_all(parent)?;
        }
        let connection = Connection::open(&path)?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS projects_updated_at_idx ON projects(updated_at DESC);",
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
            path,
        })
    }
}

impl ProjectRepository for SqliteProjectRepository {
    fn name(&self) -> &'static str {
        "SQLite (local)"
    }
    fn location(&self) -> String {
        self.path.clone()
    }
    fn list(&self) -> Result<Vec<Project>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "Local project database is unavailable.")?;
        let mut statement = connection
            .prepare("SELECT data FROM projects ORDER BY updated_at DESC")
            .map_err(|_| "Could not read the local project database.")?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|_| "Could not list projects.")?;
        rows.map(|row| {
            let data = row.map_err(|_| "Could not read a saved project.".to_owned())?;
            serde_json::from_str(&data)
                .map_err(|_| "A saved project contains unreadable data.".to_owned())
        })
        .collect()
    }
    fn get(&self, id: &str) -> Result<Option<Project>, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "Local project database is unavailable.")?;
        let data = connection
            .query_row("SELECT data FROM projects WHERE id=?1", [id], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(|_| "Could not read the local project database.")?;
        data.map(|json| {
            serde_json::from_str(&json).map_err(|_| {
                "This project could not be read; its saved data may be damaged.".into()
            })
        })
        .transpose()
    }
    fn save(&self, project: &Project) -> Result<(), String> {
        self.save_batch(std::slice::from_ref(project))
    }
    fn save_batch(&self, projects: &[Project]) -> Result<(), String> {
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| "Local project database is unavailable.")?;
        let transaction = connection
            .transaction()
            .map_err(|_| "Could not begin saving projects.")?;
        for project in projects {
            let data =
                serde_json::to_string(project).map_err(|_| "Could not serialize project data.")?;
            transaction.execute("INSERT INTO projects(id,data,updated_at) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at", params![project.id, data, project.updated_at]).map_err(|_| "Could not save this project to the local database.")?;
        }
        transaction
            .commit()
            .map_err(|_| "Could not finish saving projects.".to_owned())
    }
    fn delete(&self, id: &str) -> Result<bool, String> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| "Local project database is unavailable.")?;
        connection
            .execute("DELETE FROM projects WHERE id=?1", [id])
            .map(|count| count > 0)
            .map_err(|_| "Could not delete this project.".to_owned())
    }
}

#[derive(Deserialize)]
struct DataRow {
    data: Project,
}

pub struct SupabaseProjectRepository {
    url: String,
    key: String,
    client: Client,
}

impl SupabaseProjectRepository {
    fn new(url: String, key: String) -> Result<Self, Box<dyn std::error::Error>> {
        Ok(Self {
            url: url.trim_end_matches('/').to_owned(),
            key,
            client: Client::builder().build()?,
        })
    }
    fn endpoint(&self) -> String {
        format!("{}/rest/v1/projects", self.url)
    }
    fn request(
        &self,
        request: reqwest::blocking::RequestBuilder,
    ) -> Result<reqwest::blocking::Response, String> {
        let response = request.header("apikey", &self.key).bearer_auth(&self.key).send().map_err(|_| "Could not connect to the Supabase project database. Check the server connection settings.")?;
        if !response.status().is_success() {
            return Err(format!(
                "Supabase project database returned HTTP {}. Confirm supabase/schema.sql has been applied.",
                response.status()
            ));
        }
        Ok(response)
    }
}

impl ProjectRepository for SupabaseProjectRepository {
    fn name(&self) -> &'static str {
        "Supabase (Postgres)"
    }
    fn location(&self) -> String {
        "Supabase project database".into()
    }
    fn list(&self) -> Result<Vec<Project>, String> {
        let rows: Vec<DataRow> = self
            .request(
                self.client
                    .get(self.endpoint())
                    .query(&[("select", "data"), ("order", "updated_at.desc")]),
            )?
            .json()
            .map_err(|_| "Could not decode projects from Supabase.")?;
        Ok(rows.into_iter().map(|row| row.data).collect())
    }
    fn get(&self, id: &str) -> Result<Option<Project>, String> {
        let rows: Vec<DataRow> = self
            .request(
                self.client
                    .get(self.endpoint())
                    .query(&[("select", "data"), ("id", &format!("eq.{id}"))]),
            )?
            .json()
            .map_err(|_| "Could not decode the project from Supabase.")?;
        Ok(rows.into_iter().next().map(|row| row.data))
    }
    fn save(&self, project: &Project) -> Result<(), String> {
        self.save_batch(std::slice::from_ref(project))
    }
    fn save_batch(&self, projects: &[Project]) -> Result<(), String> {
        let rows: Vec<_> = projects.iter().map(|project| serde_json::json!({"id": project.id, "data": project, "updated_at": project.updated_at})).collect();
        self.request(
            self.client
                .post(self.endpoint())
                .query(&[("on_conflict", "id")])
                .header("Prefer", "resolution=merge-duplicates,return=minimal")
                .json(&rows),
        )?;
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<bool, String> {
        let rows: Vec<serde_json::Value> = self
            .request(
                self.client
                    .delete(self.endpoint())
                    .query(&[("id", format!("eq.{id}")), ("select", "id".to_owned())])
                    .header("Prefer", "return=representation"),
            )?
            .json()
            .map_err(|_| "Could not confirm project deletion in Supabase.")?;
        Ok(!rows.is_empty())
    }
}
