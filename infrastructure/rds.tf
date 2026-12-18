# PostgreSQL instance that stores the onboarding allow-list used by the
# fleet provisioning pre-provisioning hook (see lambdas/onboard-hook/).
#
# The onboard_list table is NOT created manually. The NestJS backend creates
# it on first startup (migration in backend/src/lib/onboard.ts,
# ONBOARD_TABLE_SQL, guarded by CREATE TABLE IF NOT EXISTS). Do not create it
# by hand: a partially defined table would not be repaired by IF NOT EXISTS.
# Final schema for reference: device_id TEXT PRIMARY KEY, owner TEXT,
# status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed')),
# created_at TIMESTAMPTZ NOT NULL DEFAULT now(), claimed_at TIMESTAMPTZ.
# Second table created by the same bootstrap: device_ownership(device_id TEXT
# PRIMARY KEY, user_sub TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT
# now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()).
# A device is admitted by inserting a pending row through the admin API or:
#   INSERT INTO onboard_list (device_id) VALUES ('my-device-id');
#
# SECURITY TRADE-OFF (documented): the backend runs on the user laptop
# without a fixed IP, so port 5432 is open to the internet. Mitigations:
# 32-character random master password, encrypted storage, db.t4g.micro.

resource "random_password" "onboard_db_master" {
  length  = 32
  special = true
  # RDS rejects '/', '"', '@' and space in master passwords.
  override_special = "!#$%&*()-_=+[]{}:?"
}

resource "aws_secretsmanager_secret" "onboard_db" {
  name = "${var.project}/onboard-db"
}

resource "aws_secretsmanager_secret_version" "onboard_db" {
  secret_id = aws_secretsmanager_secret.onboard_db.id
  # username and dbname mirror aws_db_instance.onboard arguments below.
  secret_string = jsonencode({
    username = local.onboard_db_username
    password = random_password.onboard_db_master.result
    host     = aws_db_instance.onboard.address
    port     = 5432
    dbname   = local.onboard_db_name
  })
}

data "aws_vpc" "default" {
  default = true
}

# Default VPC subnets. aws_subnets returns ids in nondeterministic order,
# which is fine for the subnet group and the Lambda VPC config.
data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
}

resource "aws_db_subnet_group" "onboard" {
  name       = "${var.project}-onboard"
  subnet_ids = data.aws_subnets.default.ids
}

resource "aws_security_group" "onboard_db" {
  name        = "${var.project}-onboard-db"
  description = "PostgreSQL access for the onboard DB"
  vpc_id      = data.aws_vpc.default.id
}

resource "aws_vpc_security_group_ingress_rule" "onboard_db_from_internet" {
  security_group_id = aws_security_group.onboard_db.id
  description       = "PostgreSQL from the backend on the user laptop (any IP)"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 5432
  to_port           = 5432
}

resource "aws_db_instance" "onboard" {
  identifier     = "${var.project}-onboard"
  engine         = "postgres"
  engine_version = var.rds_engine_version
  instance_class = var.rds_instance_class

  allocated_storage = 20
  storage_type      = "gp3"

  db_name  = local.onboard_db_name
  username = local.onboard_db_username
  password = random_password.onboard_db_master.result

  db_subnet_group_name   = aws_db_subnet_group.onboard.name
  vpc_security_group_ids = [aws_security_group.onboard_db.id]
  publicly_accessible    = true

  storage_encrypted       = true
  multi_az                = false
  backup_retention_period = 0
  skip_final_snapshot     = true
}
