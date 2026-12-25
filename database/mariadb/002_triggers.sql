-- Sky Track / Employee Monitor — Optional MariaDB Integrity Triggers
-- Run AFTER 001_schema.sql via phpMyAdmin SQL tab (or mysql CLI).
-- Enforces audit log immutability and prevents self-parent / circular team hierarchies.
-- Note: Some shared-hosting MariaDB accounts restrict CREATE TRIGGER without SUPER / log_bin_trust_function_creators.
-- If your Plesk user cannot create triggers, the Node.js API layer enforces the same rules.

DELIMITER $$

DROP TRIGGER IF EXISTS `trg_admin_audit_logs_immutable` $$
CREATE TRIGGER `trg_admin_audit_logs_immutable`
BEFORE UPDATE ON `admin_audit_logs`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit log records are immutable and cannot be modified';
END $$

DROP TRIGGER IF EXISTS `trg_attendance_audit_logs_immutable` $$
CREATE TRIGGER `trg_attendance_audit_logs_immutable`
BEFORE UPDATE ON `attendance_audit_logs`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit log records are immutable and cannot be modified';
END $$

DROP TRIGGER IF EXISTS `trg_chat_audit_events_immutable` $$
CREATE TRIGGER `trg_chat_audit_events_immutable`
BEFORE UPDATE ON `chat_audit_events`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit log records are immutable and cannot be modified';
END $$

DROP TRIGGER IF EXISTS `trg_teams_prevent_cycle_ins` $$
CREATE TRIGGER `trg_teams_prevent_cycle_ins`
BEFORE INSERT ON `teams`
FOR EACH ROW
BEGIN
  DECLARE v_parent_org VARCHAR(128);
  IF NEW.parent_team_id IS NOT NULL THEN
    IF NEW.parent_team_id = NEW.id THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A team cannot be its own parent';
    END IF;
    SELECT `organization_id` INTO v_parent_org FROM `teams` WHERE `id` = NEW.parent_team_id LIMIT 1;
    IF v_parent_org IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Parent team does not exist';
    END IF;
    IF v_parent_org <> NEW.organization_id THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Parent team must belong to the same organization';
    END IF;
  END IF;
END $$

DROP TRIGGER IF EXISTS `trg_teams_prevent_cycle_upd` $$
CREATE TRIGGER `trg_teams_prevent_cycle_upd`
BEFORE UPDATE ON `teams`
FOR EACH ROW
BEGIN
  DECLARE v_cur CHAR(36);
  DECLARE v_org VARCHAR(128);
  DECLARE v_depth INT DEFAULT 0;
  IF NEW.parent_team_id IS NOT NULL THEN
    IF NEW.parent_team_id = NEW.id THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A team cannot be its own parent';
    END IF;
    SELECT `organization_id` INTO v_org FROM `teams` WHERE `id` = NEW.parent_team_id LIMIT 1;
    IF v_org IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Parent team does not exist';
    END IF;
    IF v_org <> NEW.organization_id THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Parent team must belong to the same organization';
    END IF;
    SET v_cur = NEW.parent_team_id;
    WHILE v_cur IS NOT NULL AND v_depth < 64 DO
      IF v_cur = NEW.id THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Circular parent-child team hierarchy is not allowed';
      END IF;
      SET v_depth = v_depth + 1;
      SELECT `parent_team_id` INTO v_cur FROM `teams` WHERE `id` = v_cur LIMIT 1;
    END WHILE;
    IF v_depth >= 50 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Team hierarchy exceeds maximum allowed nesting depth';
    END IF;
  END IF;
END $$

DELIMITER ;
