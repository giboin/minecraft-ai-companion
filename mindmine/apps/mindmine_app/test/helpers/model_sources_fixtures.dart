import 'package:fast_immutable_collections/fast_immutable_collections.dart';

import 'local_model_fakes.dart';
import 'mocks.dart';

const modelSourcesText = '''
{
  "guide": "https://github.com/giboin/minecraft-ai-companion/blob/main/MODELS.md",
  "models": [
    {"name": "andy-4.2", "label": "Andy 4.2", "recommended": true, "memory_gb": 16,
     "url": "https://huggingface.co/andy/resolve/main/andy-4.2.q4_k_m.gguf", "bytes": 5627044160},
    {"name": "gemma-4-12b-it-qat", "label": "Gemma 4 12B", "smarter": true, "slower": true, "memory_gb": 16,
     "url": "https://huggingface.co/gemma/resolve/main/gemma-4-12B-it-QAT-Q4_0.gguf", "bytes": 6975879008}
  ],
  "servers": [
    {"id": "ollama", "name": "Ollama", "url": "http://localhost:11434/v1"}
  ],
  "services": [
    {"api": "openai", "name": "OpenAI", "key": "OPENAI_API_KEY", "hint": "gpt-…"},
    {"api": "anthropic", "name": "Anthropic", "key": "ANTHROPIC_API_KEY", "hint": "claude-haiku-…"}
  ]
}
''';

FakeMindServerService buildModelDialogMindServer({
  IMap<String, Object?> responses = const IMapConst({}),
}) => FakeMindServerService(
  texts: const IMapConst({'/model_sources.json': modelSourcesText}),
  responses: <String, Object?>{
    'get-model': appModelAnswer(testLocalModel.name),
    'list-server-models': {
      'models': ['gemma4:12b', 'qwen3.6:35b-a3b'],
    },
  }.lock.addAll(responses),
);
