import { NodeSDK } from '@opentelemetry/sdk-node'

// Where the spans go is read from the environment: OTEL_EXPORTER_OTLP_ENDPOINT for a collector,
// http://localhost:4318 without it, or OTEL_TRACES_EXPORTER=console to see them here.
const sdk = new NodeSDK({ serviceName: 'shop' })
sdk.start()

// Once the server has closed nothing is left to run, and what was not sent yet is sent.
process.once('beforeExit', () => {
  sdk.shutdown().catch((error) => console.error('Telemetry was not sent', error))
})
