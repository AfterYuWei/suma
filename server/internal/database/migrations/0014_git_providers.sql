CREATE TABLE git_provider_apps (
    id bigserial PRIMARY KEY,
    provider_type varchar(32) NOT NULL CHECK (provider_type IN ('github')),
    name varchar(128) NOT NULL,
    app_id bigint NOT NULL,
    slug varchar(128) NOT NULL DEFAULT '',
    html_url text NOT NULL DEFAULT '',
    owner_login varchar(128) NOT NULL DEFAULT '',
    owner_type varchar(32) NOT NULL DEFAULT '',
    private_key_ciphertext bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider_type, app_id)
);

CREATE TABLE git_provider_connections (
    id bigserial PRIMARY KEY,
    provider_type varchar(32) NOT NULL CHECK (provider_type IN ('github', 'gitlab', 'cnb')),
    name varchar(128) NOT NULL UNIQUE,
    app_record_id bigint REFERENCES git_provider_apps(id) ON DELETE RESTRICT,
    base_url text NOT NULL,
    allow_private boolean NOT NULL DEFAULT false,
    custom_ca_ciphertext bytea,
    installation_id bigint,
    external_account_id varchar(128) NOT NULL DEFAULT '',
    external_account_login varchar(128) NOT NULL DEFAULT '',
    external_account_type varchar(32) NOT NULL DEFAULT '',
    token_ciphertext bytea,
    token_fingerprint varchar(64) NOT NULL DEFAULT '',
    status varchar(32) NOT NULL DEFAULT 'connected',
    last_error text NOT NULL DEFAULT '',
    last_verified_at timestamptz,
    last_used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_git_provider_conn_github_install
    ON git_provider_connections(app_record_id, installation_id)
    WHERE provider_type = 'github' AND installation_id IS NOT NULL;

CREATE TABLE git_provider_connection_nodes (
    connection_id bigint NOT NULL REFERENCES git_provider_connections(id) ON DELETE CASCADE,
    node_id varchar(64) NOT NULL,
    PRIMARY KEY (connection_id, node_id)
);

CREATE TABLE git_provider_oauth_states (
    state_hash varchar(64) PRIMARY KEY,
    flow varchar(32) NOT NULL CHECK (flow IN ('github_manifest', 'github_install')),
    user_id bigint NOT NULL,
    app_record_id bigint,
    connection_name varchar(128) NOT NULL DEFAULT '',
    target_org varchar(128) NOT NULL DEFAULT '',
    authorized_node_ids_json text NOT NULL DEFAULT '[]',
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_git_provider_oauth_states_expires ON git_provider_oauth_states(expires_at);

ALTER TABLE delivery_projects ADD COLUMN git_connection_id bigint;
ALTER TABLE delivery_projects ADD COLUMN remote_repo_id varchar(128) NOT NULL DEFAULT '';
ALTER TABLE delivery_projects ADD COLUMN remote_repo_full_name varchar(256) NOT NULL DEFAULT '';
CREATE INDEX idx_delivery_projects_git_connection_id ON delivery_projects(git_connection_id);

ALTER TABLE delivery_records ADD COLUMN git_connection_id bigint;

ALTER TABLE project_cds ADD COLUMN git_connection_id bigint;
ALTER TABLE project_cds ADD COLUMN remote_repo_id varchar(128) NOT NULL DEFAULT '';
ALTER TABLE project_cds ADD COLUMN remote_repo_full_name varchar(256) NOT NULL DEFAULT '';
CREATE INDEX idx_project_cds_git_connection_id ON project_cds(git_connection_id);
