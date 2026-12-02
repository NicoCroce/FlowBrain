terraform {
  required_version = ">= 1.5"
}

# resource "aws_s3_bucket" "comentado" {}

resource "aws_lambda_function" "api" {
  function_name = "products"
  handler       = "dist/lambda.handler"
  runtime       = "nodejs20.x"
  memory_size   = 512
  environment {
    variables = {
      TABLE = "products"
      KEY = var.key
    }
  }
}

resource "aws_apigatewayv2_route" "list" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "GET /products"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_route" "rest" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "ANY /products/{proxy+}"
}

module "red" {
  source = "./modules/red"
  cidr   = "10.0.0.0/16"
}
