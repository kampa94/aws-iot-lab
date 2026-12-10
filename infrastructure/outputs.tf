output "iot_endpoint" {
  description = "AWS IoT Core data plane endpoint (ATS)"
  value       = data.aws_iot_endpoint.data.endpoint_address
}

output "claim_certificate_pem" {
  description = "Claim certificate PEM for fleet provisioning. Export: terraform output -raw claim_certificate_pem > ../nesxpressed-emulator/certs/aws/claim.crt"
  value       = aws_iot_certificate.claim.certificate_pem
  sensitive   = true
}

output "claim_private_key" {
  description = "Claim private key PEM for fleet provisioning. Export: terraform output -raw claim_private_key > ../nesxpressed-emulator/certs/aws/claim.key"
  value       = aws_iot_certificate.claim.private_key
  sensitive   = true
}

output "telemetry_table_name" {
  description = "DynamoDB table for device telemetry"
  value       = aws_dynamodb_table.telemetry.name
}
