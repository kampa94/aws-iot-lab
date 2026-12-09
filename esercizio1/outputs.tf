output "iot_endpoint" {
  value = data.aws_iot_endpoint.data.endpoint_address
}

output "certificate_pem" {
  value     = aws_iot_certificate.device.certificate_pem
  sensitive = true
}

output "private_key" {
  value     = aws_iot_certificate.device.private_key
  sensitive = true
}

output "bucket_name" {
  value = aws_s3_bucket.raw.bucket
}

output "table_name" {
  value = aws_dynamodb_table.data.name
}
