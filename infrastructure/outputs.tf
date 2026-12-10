output "iot_endpoint" {
  description = "AWS IoT Core data plane endpoint (ATS)"
  value       = data.aws_iot_endpoint.data.endpoint_address
}

output "certificate_pem" {
  description = "Device certificate PEM. Export: terraform output -raw certificate_pem > ../nesxpressed-emulator/certs/aws/device.crt"
  value       = aws_iot_certificate.device.certificate_pem
  sensitive   = true
}

output "private_key" {
  description = "Device private key PEM. Export: terraform output -raw private_key > ../nesxpressed-emulator/certs/aws/device.key"
  value       = aws_iot_certificate.device.private_key
  sensitive   = true
}

output "telemetry_table_name" {
  description = "DynamoDB table for device telemetry"
  value       = aws_dynamodb_table.telemetry.name
}
