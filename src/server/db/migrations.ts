/**
 * ==============================================================================
 * PROYECTO: Wisdom Academy Platform - Migraciones de Base de Datos
 * ARCHIVO: src/server/db/migrations.ts
 *
 * Mantiene el historial canónico y versionado del esquema de Wisdom Academy.
 * Compatible tanto con SQLite local (node:sqlite) como con Turso (libSQL).
 * ==============================================================================
 */

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'modelo_central_identidad_productos_y_accesos',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        email_verified INTEGER NOT NULL DEFAULT 0,
        display_name TEXT,
        username TEXT COLLATE NOCASE UNIQUE,
        password_hash TEXT,
        password_updated_at TEXT,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','invited')),
        is_minor INTEGER NOT NULL DEFAULT 0,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS identities (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        subject TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE,
        email_verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_login_at TEXT,
        UNIQUE (provider, subject)
      );
      CREATE INDEX IF NOT EXISTS ix_identities_user ON identities(user_id);

      CREATE TABLE IF NOT EXISTS roles (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        rank INTEGER NOT NULL DEFAULT 100,
        is_system INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS permissions (
        code TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        category TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_code TEXT NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
        permission_code TEXT NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
        PRIMARY KEY (role_code, permission_code)
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_code TEXT NOT NULL REFERENCES roles(code),
        granted_by TEXT,
        granted_at TEXT NOT NULL,
        revoked_by TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_user_roles_user ON user_roles(user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_user_roles_active
        ON user_roles(user_id, role_code) WHERE revoked_at IS NULL;

      CREATE TABLE IF NOT EXISTS user_permissions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_code TEXT NOT NULL REFERENCES permissions(code),
        granted_by TEXT,
        granted_at TEXT NOT NULL,
        expires_at TEXT,
        revoked_by TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_user_permissions_user ON user_permissions(user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_user_permissions_active
        ON user_permissions(user_id, permission_code) WHERE revoked_at IS NULL;

      CREATE TABLE IF NOT EXISTS sessions (
        id_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked_at TEXT,
        ip_hash TEXT,
        ua_hash TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS ix_sessions_expiry ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS resources (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL CHECK (type IN ('course','workshop','grade','homeschool_program','material','collection')),
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft','published','archived')),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_resources_type ON resources(type);

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
        price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
        currency TEXT NOT NULL DEFAULT 'USD',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_products_status ON products(status);

      CREATE TABLE IF NOT EXISTS product_resources (
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        PRIMARY KEY (product_id, resource_id)
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','paid','failed','cancelled','refunded','reversed','free')),
        subtotal_cents INTEGER NOT NULL,
        discount_cents INTEGER NOT NULL DEFAULT 0,
        total_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        discount_id TEXT,
        discount_code_id TEXT,
        paypal_order_id TEXT,
        paypal_capture_id TEXT,
        paypal_approval_url TEXT,
        idempotency_key TEXT,
        notes TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        paid_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_orders_user ON orders(user_id);
      CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_paypal ON orders(paypal_order_id)
        WHERE paypal_order_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_idempotency ON orders(user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        title_snapshot TEXT NOT NULL,
        unit_price_cents INTEGER NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS ix_order_items_order ON order_items(order_id);

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id),
        provider TEXT NOT NULL CHECK (provider IN ('paypal','free')),
        kind TEXT NOT NULL CHECK (kind IN ('capture','refund','reversal','free')),
        provider_txn_id TEXT,
        amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_transactions_order ON transactions(order_id);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_transactions_provider_txn
        ON transactions(provider, provider_txn_id) WHERE provider_txn_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS webhook_events (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        resource_id TEXT,
        status TEXT NOT NULL DEFAULT 'received',
        created_at TEXT NOT NULL,
        processed_at TEXT,
        UNIQUE (provider, event_id)
      );

      CREATE TABLE IF NOT EXISTS enrollments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        product_id TEXT REFERENCES products(id),
        resource_id TEXT REFERENCES resources(id),
        student_profile_id TEXT,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('pending','active','paused','revoked','completed')),
        origin TEXT NOT NULL,
        order_id TEXT REFERENCES orders(id),
        gift_redemption_id TEXT,
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_enrollments_user ON enrollments(user_id);

      CREATE TABLE IF NOT EXISTS entitlements (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        resource_id TEXT NOT NULL REFERENCES resources(id),
        origin TEXT NOT NULL CHECK (origin IN (
          'purchase','gift','promo_full','scholarship','founder_invitation',
          'investor_invitation','manual_owner','enrollment','bundle','migration'
        )),
        origin_ref TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('pending','active','paused','revoked','expired')),
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        granted_by TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_by TEXT,
        revoke_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_entitlements_user ON entitlements(user_id);
      CREATE INDEX IF NOT EXISTS ix_entitlements_resource ON entitlements(resource_id);
      CREATE INDEX IF NOT EXISTS ix_entitlements_end ON entitlements(ends_at);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_entitlements_grant
        ON entitlements(user_id, resource_id, origin, origin_ref) WHERE status <> 'revoked';

      CREATE TABLE IF NOT EXISTS global_access_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL CHECK (kind IN ('founder','investor','owner','manual')),
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('pending','active','paused','revoked','expired')),
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        origin TEXT NOT NULL,
        origin_ref TEXT NOT NULL DEFAULT '',
        granted_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT,
        revoke_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_global_access_user ON global_access_grants(user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_global_access_grant
        ON global_access_grants(user_id, kind, origin, origin_ref) WHERE status <> 'revoked';

      CREATE TABLE IF NOT EXISTS discounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('percentage','fixed','full')),
        value INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','expired')),
        applies_all INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        max_uses INTEGER,
        max_uses_per_user INTEGER,
        min_purchase_cents INTEGER NOT NULL DEFAULT 0,
        stackable INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS discount_codes (
        id TEXT PRIMARY KEY,
        discount_id TEXT NOT NULL REFERENCES discounts(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL UNIQUE,
        code_hint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked')),
        created_by TEXT,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_discount_codes_discount ON discount_codes(discount_id);

      CREATE TABLE IF NOT EXISTS discount_resources (
        discount_id TEXT NOT NULL REFERENCES discounts(id) ON DELETE CASCADE,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        PRIMARY KEY (discount_id, resource_id)
      );

      CREATE TABLE IF NOT EXISTS discount_redemptions (
        id TEXT PRIMARY KEY,
        discount_code_id TEXT NOT NULL REFERENCES discount_codes(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        order_id TEXT NOT NULL REFERENCES orders(id),
        amount_cents INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','consumed','released')),
        created_at TEXT NOT NULL,
        consumed_at TEXT,
        UNIQUE (order_id)
      );
      CREATE INDEX IF NOT EXISTS ix_discount_redemptions_code ON discount_redemptions(discount_code_id);
      CREATE INDEX IF NOT EXISTS ix_discount_redemptions_user ON discount_redemptions(user_id);

      CREATE TABLE IF NOT EXISTS gift_codes (
        id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        code_hint TEXT NOT NULL,
        label TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked','exhausted')),
        max_redemptions INTEGER NOT NULL DEFAULT 1,
        redemption_count INTEGER NOT NULL DEFAULT 0,
        redeem_by TEXT,
        access_starts_at TEXT,
        duration_days INTEGER,
        duration_months INTEGER,
        ends_at TEXT,
        unlimited INTEGER NOT NULL DEFAULT 0,
        recipient_email TEXT COLLATE NOCASE,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS gift_code_resources (
        gift_code_id TEXT NOT NULL REFERENCES gift_codes(id) ON DELETE CASCADE,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        PRIMARY KEY (gift_code_id, resource_id)
      );

      CREATE TABLE IF NOT EXISTS gift_redemptions (
        id TEXT PRIMARY KEY,
        gift_code_id TEXT NOT NULL REFERENCES gift_codes(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        redeemed_at TEXT NOT NULL,
        access_starts_at TEXT NOT NULL,
        access_ends_at TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked')),
        UNIQUE (gift_code_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS ix_gift_redemptions_user ON gift_redemptions(user_id);

      CREATE TABLE IF NOT EXISTS invitations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('founder','investor')),
        mode TEXT NOT NULL CHECK (mode IN ('nominated','open')),
        email TEXT COLLATE NOCASE,
        token_hash TEXT NOT NULL UNIQUE,
        token_hint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','revoked','exhausted')),
        max_uses INTEGER NOT NULL DEFAULT 1,
        use_count INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT NOT NULL,
        expires_at TEXT,
        access_starts_at TEXT,
        access_days INTEGER,
        access_months INTEGER,
        access_ends_at TEXT,
        unlimited INTEGER NOT NULL DEFAULT 1,
        label TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS invitation_redemptions (
        id TEXT PRIMARY KEY,
        invitation_id TEXT NOT NULL REFERENCES invitations(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        redeemed_at TEXT NOT NULL,
        grant_id TEXT,
        UNIQUE (invitation_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS student_profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        full_name TEXT NOT NULL,
        age INTEGER,
        grade TEXT,
        subnivel TEXT,
        folder_code TEXT,
        profile_agent TEXT,
        language TEXT NOT NULL DEFAULT 'ES',
        portfolio_owner TEXT,
        mentor_email TEXT,
        moodle_user_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS guardian_students (
        id TEXT PRIMARY KEY,
        guardian_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
        relationship TEXT NOT NULL DEFAULT 'tutor',
        verified_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (guardian_user_id, student_profile_id)
      );

      CREATE TABLE IF NOT EXISTS grade_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        resource_id TEXT REFERENCES resources(id),
        legacy_course_id INTEGER,
        trimester INTEGER NOT NULL CHECK (trimester IN (1,2,3)),
        grade REAL NOT NULL CHECK (grade >= 0 AND grade <= 10),
        updated_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, resource_id, trimester)
      );

      CREATE TABLE IF NOT EXISTS crm_contacts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        name TEXT,
        phone TEXT,
        status TEXT NOT NULL DEFAULT 'lead' CHECK (status IN ('lead','customer','guardian','inactive')),
        consent_email INTEGER NOT NULL DEFAULT 0,
        consent_updated_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        actor_user_id TEXT,
        actor_role TEXT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        before_json TEXT,
        after_json TEXT,
        ip_hash TEXT,
        ua_hash TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_audit_created ON audit_log(created_at);
      CREATE INDEX IF NOT EXISTS ix_audit_entity ON audit_log(entity_type, entity_id);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT
      );

      CREATE TABLE IF NOT EXISTS rate_limits (
        bucket TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (bucket, key_hash, window_start)
      );
    `,
  },
  {
    version: 2,
    name: 'calendario_y_plan_academico_anual',
    sql: `
      CREATE TABLE IF NOT EXISTS academic_years (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        total_school_days INTEGER NOT NULL DEFAULT 200,
        regime TEXT NOT NULL DEFAULT 'SIERRA_AMAZONIA',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS academic_calendar_events (
        id TEXT PRIMARY KEY,
        academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
        event_date TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        description TEXT,
        UNIQUE (academic_year_id, event_date, title)
      );
      CREATE INDEX IF NOT EXISTS ix_academic_events_year_date
        ON academic_calendar_events(academic_year_id, event_date);

      CREATE TABLE IF NOT EXISTS academic_plans (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        academic_year_id TEXT NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
        day_number INTEGER NOT NULL,
        plan_date TEXT NOT NULL,
        week_number INTEGER NOT NULL,
        trimester INTEGER NOT NULL CHECK (trimester IN (1,2,3)),
        title TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'published',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, plan_date)
      );
      CREATE INDEX IF NOT EXISTS ix_academic_plans_user_date
        ON academic_plans(user_id, plan_date);
      CREATE INDEX IF NOT EXISTS ix_academic_plans_year
        ON academic_plans(academic_year_id);

      CREATE TABLE IF NOT EXISTS academic_plan_subjects (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES academic_plans(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        topic TEXT NOT NULL,
        objective TEXT,
        resource_kind TEXT NOT NULL DEFAULT 'guia_diaria',
        resource_path TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_academic_subjects_plan
        ON academic_plan_subjects(plan_id);
    `,
  },
  {
    version: 3,
    name: 'cursos_talleres_drive_repasos_y_evaluaciones',
    sql: `
      CREATE TABLE IF NOT EXISTS course_programs (
        id TEXT PRIMARY KEY,
        resource_id TEXT NOT NULL UNIQUE REFERENCES resources(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('course','workshop')),
        title TEXT NOT NULL,
        subtitle TEXT,
        description TEXT,
        institution TEXT,
        level TEXT,
        audience TEXT,
        duration_label TEXT,
        objectives_json TEXT NOT NULL DEFAULT '[]',
        requirements_json TEXT NOT NULL DEFAULT '[]',
        cover_image_url TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
        drive_folder_id TEXT,
        drive_folder_url TEXT,
        drive_synced_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_course_programs_status ON course_programs(status, kind);

      CREATE TABLE IF NOT EXISTS course_modules (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'module' CHECK (kind IN ('semester','module','unit')),
        position INTEGER NOT NULL DEFAULT 0,
        description TEXT,
        drive_folder_id TEXT,
        drive_folder_url TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_course_modules_program
        ON course_modules(program_id, position);

      CREATE TABLE IF NOT EXISTS course_lessons (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT NOT NULL REFERENCES course_modules(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        youtube_video_ids_json TEXT NOT NULL DEFAULT '[]',
        pages_label TEXT,
        duration_label TEXT,
        drive_folder_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_course_lessons_module
        ON course_lessons(module_id, position);
      CREATE INDEX IF NOT EXISTS ix_course_lessons_program
        ON course_lessons(program_id);

      CREATE TABLE IF NOT EXISTS course_materials (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT REFERENCES course_modules(id) ON DELETE CASCADE,
        lesson_id TEXT REFERENCES course_lessons(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('drive_file','drive_folder','external_link','text','full_text')),
        title TEXT NOT NULL,
        url TEXT,
        drive_file_id TEXT,
        visibility TEXT NOT NULL DEFAULT 'student' CHECK (visibility IN ('student','staff')),
        position INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_course_materials_program
        ON course_materials(program_id, position);
      CREATE INDEX IF NOT EXISTS ix_course_materials_lesson
        ON course_materials(lesson_id, position);

      CREATE TABLE IF NOT EXISTS lesson_progress (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL REFERENCES course_lessons(id) ON DELETE CASCADE,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'in_progress'
          CHECK (status IN ('in_progress','completed')),
        playback_seconds INTEGER NOT NULL DEFAULT 0 CHECK (playback_seconds >= 0),
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, lesson_id)
      );
      CREATE INDEX IF NOT EXISTS ix_lesson_progress_user_program
        ON lesson_progress(user_id, program_id);

      CREATE TABLE IF NOT EXISTS weekly_reviews (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT REFERENCES course_modules(id) ON DELETE SET NULL,
        week_label TEXT NOT NULL,
        title TEXT NOT NULL,
        content_md TEXT NOT NULL,
        source_refs_json TEXT NOT NULL DEFAULT '[]',
        is_ai_generated INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
        position INTEGER NOT NULL DEFAULT 0,
        published_at TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_weekly_reviews_program
        ON weekly_reviews(program_id, position);

      CREATE TABLE IF NOT EXISTS assessments (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT REFERENCES course_modules(id) ON DELETE SET NULL,
        kind TEXT NOT NULL CHECK (kind IN ('midterm','final','practice')),
        origin TEXT NOT NULL DEFAULT 'generated' CHECK (origin IN ('official','generated')),
        title TEXT NOT NULL,
        instructions TEXT,
        status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft','review','published','archived')),
        attempts_allowed INTEGER NOT NULL DEFAULT 1 CHECK (attempts_allowed >= 1 AND attempts_allowed <= 10),
        time_limit_minutes INTEGER CHECK (time_limit_minutes IS NULL OR time_limit_minutes BETWEEN 1 AND 600),
        pass_percentage REAL CHECK (pass_percentage IS NULL OR (pass_percentage >= 0 AND pass_percentage <= 100)),
        opens_at TEXT,
        closes_at TEXT,
        grading_mode TEXT NOT NULL DEFAULT 'equal_weight',
        source_refs_json TEXT NOT NULL DEFAULT '[]',
        audit_json TEXT NOT NULL DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_assessments_program
        ON assessments(program_id, kind);

      CREATE TABLE IF NOT EXISTS assessment_questions (
        id TEXT PRIMARY KEY,
        assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('true_false','multiple_choice')),
        prompt TEXT NOT NULL,
        options_json TEXT NOT NULL DEFAULT '[]',
        correct_key TEXT NOT NULL,
        source_ref TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        review_state TEXT NOT NULL DEFAULT 'approved'
          CHECK (review_state IN ('approved','needs_review')),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_assessment_questions_assessment
        ON assessment_questions(assessment_id, position);

      CREATE TABLE IF NOT EXISTS assessment_attempts (
        id TEXT PRIMARY KEY,
        assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        attempt_number INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'in_progress'
          CHECK (status IN ('in_progress','submitted','graded','void')),
        started_at TEXT NOT NULL,
        submitted_at TEXT,
        graded_at TEXT,
        correct_count INTEGER,
        total_questions INTEGER,
        percentage REAL,
        idempotency_key TEXT,
        UNIQUE (assessment_id, user_id, attempt_number),
        UNIQUE (assessment_id, user_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS ix_assessment_attempts_user
        ON assessment_attempts(user_id, assessment_id);

      CREATE TABLE IF NOT EXISTS assessment_answers (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
        question_id TEXT NOT NULL REFERENCES assessment_questions(id),
        selected_key TEXT,
        is_correct INTEGER NOT NULL DEFAULT 0,
        UNIQUE (attempt_id, question_id)
      );

      CREATE TABLE IF NOT EXISTS course_grade_reports (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL UNIQUE REFERENCES assessment_attempts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
        generated_at TEXT NOT NULL,
        drive_file_id TEXT,
        drive_url TEXT,
        drive_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (drive_status IN ('pending','synced','failed','skipped')),
        drive_error TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_course_grade_reports_user
        ON course_grade_reports(user_id, program_id);

      CREATE TABLE IF NOT EXISTS course_import_runs (
        id TEXT PRIMARY KEY,
        program_id TEXT REFERENCES course_programs(id) ON DELETE SET NULL,
        kind TEXT NOT NULL,
        filename TEXT NOT NULL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS drive_folders (
        id TEXT PRIMARY KEY,
        parent_id TEXT,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        purpose TEXT NOT NULL,
        web_view_link TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_drive_folders_parent ON drive_folders(parent_id);
    `,
  },
  {
    version: 4,
    name: 'version_de_examen_en_intentos_e_informes',
    sql: `
      ALTER TABLE assessment_attempts
        ADD COLUMN assessment_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE course_grade_reports
        ADD COLUMN assessment_version INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 5,
    name: 'producto_de_catalogo_para_cursos_y_talleres',
    sql: `
      ALTER TABLE course_programs
        ADD COLUMN catalog_product_id TEXT;
    `,
  },
  {
    version: 6,
    name: 'repasos_semanales_en_vivo',
    sql: `
      CREATE TABLE IF NOT EXISTS weekly_meetings (
        id TEXT PRIMARY KEY,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT REFERENCES course_modules(id) ON DELETE SET NULL,
        week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 99),
        title TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'google_meet'
          CHECK (provider IN ('google_meet','jitsi','daily','bigbluebutton','zoom','teams','custom')),
        embed_mode TEXT NOT NULL DEFAULT 'external'
          CHECK (embed_mode IN ('iframe','external','sdk')),
        join_url TEXT NOT NULL,
        host_url TEXT,
        host_name TEXT,
        starts_at TEXT,
        ends_at TEXT,
        timezone TEXT NOT NULL DEFAULT 'America/Guayaquil',
        status TEXT NOT NULL DEFAULT 'published'
          CHECK (status IN ('draft','published','live','completed','cancelled')),
        student_note TEXT,
        staff_note TEXT,
        recording_url TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (program_id, week_number)
      );
      CREATE INDEX IF NOT EXISTS ix_weekly_meetings_program
        ON weekly_meetings(program_id, week_number);

      INSERT OR IGNORE INTO permissions (code, description, category)
      VALUES ('meetings.manage', 'Gestionar salas de repaso semanal y enlaces de videollamada', 'academico');
    `,
  },
  {
    version: 7,
    name: 'indice_de_sesiones_revocadas',
    sql: `
      CREATE INDEX IF NOT EXISTS ix_sessions_revoked ON sessions(revoked_at);
    `,
  },
  {
    version: 8,
    name: 'estado_de_precio_explicito_en_productos',
    sql: `
      ALTER TABLE products
        ADD COLUMN price_status TEXT NOT NULL DEFAULT 'defined'
        CHECK (price_status IN ('defined','pending'));

      UPDATE products
      SET price_status = 'pending'
      WHERE price_cents = 0 AND slug LIKE 'wa-programa-%';
    `,
  },
  {
    version: 9,
    name: 'compra_invitada_registro_posterior_y_tokens_de_cuenta',
    sql: `
      -- Compra sin cuenta: la orden conserva el correo del comprador y un
      -- usuario interno sin credenciales mantiene la integridad de las claves
      -- foráneas existentes. El acceso se concede al completar el registro.
      ALTER TABLE orders ADD COLUMN buyer_email TEXT COLLATE NOCASE;
      ALTER TABLE orders ADD COLUMN buyer_name TEXT;
      ALTER TABLE orders ADD COLUMN checkout_mode TEXT NOT NULL DEFAULT 'account'
        CHECK (checkout_mode IN ('account','guest'));
      ALTER TABLE orders ADD COLUMN registration_status TEXT NOT NULL DEFAULT 'not_required'
        CHECK (registration_status IN ('not_required','pending','completed','expired'));
      ALTER TABLE orders ADD COLUMN registered_user_id TEXT REFERENCES users(id);
      ALTER TABLE orders ADD COLUMN registration_completed_at TEXT;

      UPDATE orders
      SET buyer_email = (SELECT email FROM users WHERE users.id = orders.user_id)
      WHERE buyer_email IS NULL;
      UPDATE orders
      SET buyer_name = (SELECT display_name FROM users WHERE users.id = orders.user_id)
      WHERE buyer_name IS NULL;

      CREATE INDEX IF NOT EXISTS ix_orders_buyer_email ON orders(buyer_email);
      CREATE INDEX IF NOT EXISTS ix_orders_registration_status ON orders(registration_status);

      INSERT OR IGNORE INTO users
        (id, email, email_verified, display_name, username, password_hash,
         password_updated_at, must_change_password, status, is_minor, created_at, updated_at)
      VALUES
        ('usr_guest_checkout', 'guest-checkout@internal.invalid', 0, 'Compra invitada',
         NULL, NULL, NULL, 0, 'suspended', 0,
         strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

      ALTER TABLE discount_redemptions ADD COLUMN buyer_email TEXT COLLATE NOCASE;
      UPDATE discount_redemptions
      SET buyer_email = (SELECT email FROM users WHERE users.id = discount_redemptions.user_id)
      WHERE buyer_email IS NULL;

      CREATE TABLE IF NOT EXISTS checkout_registrations (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
        buyer_email TEXT NOT NULL COLLATE NOCASE,
        buyer_name TEXT,
        buyer_first_name TEXT,
        buyer_last_name TEXT,
        buyer_document_type TEXT,
        buyer_document_number TEXT,
        buyer_country TEXT,
        buyer_phone TEXT,
        buyer_type TEXT NOT NULL DEFAULT 'student'
          CHECK (buyer_type IN ('student','guardian','other')),
        product_kind TEXT NOT NULL DEFAULT 'course'
          CHECK (product_kind IN ('course','workshop','program','mixed','other')),
        requires_guardian INTEGER NOT NULL DEFAULT 0,
        student_first_name TEXT,
        student_last_name TEXT,
        student_birth_date TEXT,
        student_grade TEXT,
        student_academic_notes TEXT,
        guardian_first_name TEXT,
        guardian_last_name TEXT,
        guardian_email TEXT COLLATE NOCASE,
        guardian_phone TEXT,
        guardian_relationship TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','completed','expired','revoked')),
        expires_at TEXT NOT NULL,
        completed_user_id TEXT REFERENCES users(id),
        completed_at TEXT,
        invite_sent_at TEXT,
        terms_version TEXT NOT NULL,
        terms_accepted_at TEXT,
        privacy_version TEXT NOT NULL,
        privacy_accepted_at TEXT,
        marketing_opt_in INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_checkout_registrations_status
        ON checkout_registrations(status);
      CREATE INDEX IF NOT EXISTS ix_checkout_registrations_email
        ON checkout_registrations(buyer_email);

      CREATE TABLE IF NOT EXISTS order_status_history (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        from_status TEXT,
        to_status TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT 'status_change',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_order_status_history_order
        ON order_status_history(order_id, created_at);

      INSERT INTO order_status_history (id, order_id, from_status, to_status, reason, created_at)
      SELECT 'osh_legacy_' || rowid, id, NULL, status, 'backfill', created_at
      FROM orders;

      CREATE TRIGGER IF NOT EXISTS trg_order_status_after_insert
      AFTER INSERT ON orders
      BEGIN
        INSERT INTO order_status_history (id, order_id, from_status, to_status, reason, created_at)
        VALUES (
          'osh_' || lower(hex(randomblob(16))), NEW.id, NULL, NEW.status, 'created',
          strftime('%Y-%m-%dT%H:%M:%fZ','now')
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_order_status_after_update
      AFTER UPDATE OF status ON orders
      WHEN OLD.status IS NOT NEW.status
      BEGIN
        INSERT INTO order_status_history (id, order_id, from_status, to_status, reason, created_at)
        VALUES (
          'osh_' || lower(hex(randomblob(16))), NEW.id, OLD.status, NEW.status, 'status_change',
          strftime('%Y-%m-%dT%H:%M:%fZ','now')
        );
      END;

      CREATE TABLE IF NOT EXISTS auth_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('email_verify','password_reset')),
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_auth_tokens_user ON auth_tokens(user_id, kind);

      ALTER TABLE student_profiles ADD COLUMN first_name TEXT;
      ALTER TABLE student_profiles ADD COLUMN last_name TEXT;
      ALTER TABLE student_profiles ADD COLUMN birth_date TEXT;
      ALTER TABLE student_profiles ADD COLUMN country TEXT;
      ALTER TABLE student_profiles ADD COLUMN phone TEXT;
      ALTER TABLE student_profiles ADD COLUMN document_type TEXT;
      ALTER TABLE student_profiles ADD COLUMN document_number TEXT;
      ALTER TABLE student_profiles ADD COLUMN guardian_first_name TEXT;
      ALTER TABLE student_profiles ADD COLUMN guardian_last_name TEXT;
      ALTER TABLE student_profiles ADD COLUMN guardian_email TEXT COLLATE NOCASE;
      ALTER TABLE student_profiles ADD COLUMN guardian_phone TEXT;
      ALTER TABLE student_profiles ADD COLUMN guardian_relationship TEXT;
      ALTER TABLE student_profiles ADD COLUMN registration_origin TEXT;
    `,
  },
  {
    version: 10,
    name: 'taller_paz_en_la_mesa_leads_pagos_y_reto',
    sql: `
      -- Fecha de liberación de un programa y de cada clase. Permite vender en
      -- preventa sin habilitar el contenido antes del estreno.
      ALTER TABLE course_programs ADD COLUMN release_at TEXT;
      ALTER TABLE course_lessons ADD COLUMN release_at TEXT;

      CREATE TABLE IF NOT EXISTS paz_leads (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT COLLATE NOCASE,
        phone TEXT,
        city TEXT,
        church TEXT,
        household_size INTEGER,
        whatsapp_opt_in INTEGER NOT NULL DEFAULT 1,
        consent INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'landing',
        campaign TEXT NOT NULL DEFAULT 'paz-en-la-mesa-2026',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_paz_leads_email ON paz_leads(email);
      CREATE INDEX IF NOT EXISTS ix_paz_leads_created ON paz_leads(created_at);

      CREATE TABLE IF NOT EXISTS paz_payment_intents (
        id TEXT PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        plan TEXT NOT NULL CHECK (plan IN ('presale','official','scholarship')),
        method TEXT NOT NULL CHECK (method IN ('bank_transfer','payphone')),
        amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','approved','rejected','cancelled')),
        buyer_name TEXT NOT NULL,
        buyer_email TEXT COLLATE NOCASE NOT NULL,
        buyer_phone TEXT,
        transfer_reference TEXT,
        transfer_date TEXT,
        note TEXT,
        payment_url TEXT,
        order_id TEXT REFERENCES orders(id),
        reviewed_by TEXT REFERENCES users(id),
        reviewed_at TEXT,
        review_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_paz_payments_status
        ON paz_payment_intents(status, created_at);
      CREATE INDEX IF NOT EXISTS ix_paz_payments_user
        ON paz_payment_intents(user_id, created_at);

      CREATE TABLE IF NOT EXISTS paz_challenge_progress (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),
        completed INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, program_id, day)
      );
      CREATE INDEX IF NOT EXISTS ix_paz_challenge_user
        ON paz_challenge_progress(user_id, program_id);

      INSERT OR IGNORE INTO permissions (code, description, category)
      VALUES ('paz.payments.manage', 'Validar pagos y becas del taller Paz en la mesa', 'pagos');
    `,
  },
  {
    version: 11,
    name: 'taller_paz_en_la_mesa_codigos_seguros_analitica_y_sync',
    sql: `
      -- Códigos únicos seguros de 25 caracteres para transferencias bancarias
      CREATE TABLE IF NOT EXISTS paz_access_codes (
        id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        code_preview TEXT NOT NULL,
        intent_id TEXT REFERENCES paz_payment_intents(id) ON DELETE SET NULL,
        email TEXT COLLATE NOCASE NOT NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'generated'
          CHECK (status IN ('generated','sent','redeemed','revoked')),
        generated_by TEXT REFERENCES users(id),
        generated_at TEXT NOT NULL,
        sent_at TEXT,
        sent_by TEXT REFERENCES users(id),
        expires_at TEXT,
        redeemed_at TEXT,
        redeemed_ip TEXT,
        revoked_at TEXT,
        revoked_by TEXT REFERENCES users(id),
        revoke_reason TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        is_test INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_paz_codes_hash ON paz_access_codes(code_hash);
      CREATE INDEX IF NOT EXISTS ix_paz_codes_email ON paz_access_codes(email);
      CREATE INDEX IF NOT EXISTS ix_paz_codes_status ON paz_access_codes(status);

      -- Sesiones de estudiantes y tiempo de actividad real
      CREATE TABLE IF NOT EXISTS paz_student_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL,
        last_heartbeat_at TEXT NOT NULL,
        ended_at TEXT,
        active_seconds INTEGER NOT NULL DEFAULT 0,
        idle_seconds INTEGER NOT NULL DEFAULT 0,
        video_seconds INTEGER NOT NULL DEFAULT 0,
        ip_address TEXT,
        user_agent TEXT,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active','closed','timeout')),
        is_test INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_paz_sessions_user
        ON paz_student_sessions(user_id, program_id, started_at);

      -- Actividad detallada por clase y bloque
      CREATE TABLE IF NOT EXISTS paz_lesson_activity (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        program_id TEXT NOT NULL REFERENCES course_programs(id) ON DELETE CASCADE,
        module_id TEXT NOT NULL REFERENCES course_modules(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL REFERENCES course_lessons(id) ON DELETE CASCADE,
        class_number INTEGER NOT NULL,
        block_number INTEGER NOT NULL,
        active_seconds INTEGER NOT NULL DEFAULT 0,
        video_seconds INTEGER NOT NULL DEFAULT 0,
        play_count INTEGER NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        last_active_at TEXT NOT NULL,
        is_test INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, lesson_id)
      );
      CREATE INDEX IF NOT EXISTS ix_paz_activity_user
        ON paz_lesson_activity(user_id, program_id, class_number);

      -- Cola de sincronización con Google Sheets (6 pestañas)
      CREATE TABLE IF NOT EXISTS paz_sync_queue (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        tab_target TEXT NOT NULL
          CHECK (tab_target IN ('INSCRITOS','PAGOS','CODIGOS_ACCESO','HISTORIAL_INGRESOS','ACTIVIDAD_TALLER','RESUMEN_GENERAL')),
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','synced','failed','skipped')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_paz_sync_status ON paz_sync_queue(status, created_at);

      -- Marca de pruebas para excluir de analíticas comerciales
      ALTER TABLE paz_payment_intents ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;

      INSERT OR IGNORE INTO permissions (code, description, category)
      VALUES
        ('paz.codes.manage', 'Generar, enviar y revocar códigos de acceso de 25 caracteres', 'cursos'),
        ('paz.analytics.view', 'Consultar analíticas y métricas de uso del taller Paz en la mesa', 'cursos');
    `,
  },
  {
    version: 12,
    name: 'taller_paz_en_la_mesa_comprobantes_y_crm',
    sql: `
      ALTER TABLE paz_payment_intents ADD COLUMN receipt_filename TEXT;
      ALTER TABLE paz_payment_intents ADD COLUMN receipt_mime TEXT;
      ALTER TABLE paz_payment_intents ADD COLUMN receipt_path TEXT;
      ALTER TABLE paz_payment_intents ADD COLUMN admin_notes TEXT;
    `,
  },
  {
    version: 13,
    name: 'taller_paz_en_la_mesa_comprobantes_db',
    sql: `
      CREATE TABLE IF NOT EXISTS paz_payment_receipts (
        intent_id TEXT PRIMARY KEY REFERENCES paz_payment_intents(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        data_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
];
