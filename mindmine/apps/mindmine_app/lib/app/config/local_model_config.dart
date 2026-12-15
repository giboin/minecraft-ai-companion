const modelServerPort = int.fromEnvironment(
  'MODEL_SERVER_PORT',
  defaultValue: 1234,
);

const modelContextSize = 16384;

const recommendedModelLabel = 'Andy 4.2';

const recommendedModelFileName = 'andy-4.2.q4_k_m.gguf';

const recommendedModelBytes = 5627044160;

final recommendedModelUri = Uri.parse(
  'https://huggingface.co/Mindcraft-CE/Andy-4.2-GGUF/resolve/main/'
  '$recommendedModelFileName',
);
