resource "aws_s3_bucket" "raw" {
  bucket        = "${var.project}-raw-${data.aws_caller_identity.current.account_id}"
  force_destroy = true
}
