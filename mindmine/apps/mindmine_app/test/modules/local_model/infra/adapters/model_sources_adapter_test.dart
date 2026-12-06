import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/infra/adapters/model_sources_adapter.dart';

import '../../../../helpers/model_sources_fixtures.dart';

void main() {
  group('adaptModelSources', () {
    test('reads the guide, the models, the servers and the services', () {
      final sources = adaptModelSources(modelSourcesText);

      expect(sources.guideUri?.host, equals('github.com'));
      expect(
        sources.knownModels.lastOrNull,
        equals(
          const KnownModel(
            name: 'gemma-4-12b-it-qat',
            isRecommended: false,
            isSmarter: true,
            isSlower: true,
            memoryGigabytes: 16,
          ),
        ),
      );
      expect(
        sources.servers,
        equals(
          const IListConst([
            ModelServerKind(
              id: 'ollama',
              name: 'Ollama',
              address: 'http://localhost:11434/v1',
            ),
          ]),
        ),
      );
      expect(
        sources.services.map((service) => service.api),
        orderedEquals(['openai', 'anthropic']),
      );
    });

    test('skips the entries that have no name or no address', () {
      final sources = adaptModelSources(
        '{"models": [{"memory_gb": 8}], "servers": [{"id": "x"}], '
        '"services": [{"api": "y"}]}',
      );

      expect(sources.guideUri, isNull);
      expect(sources.knownModels, isEmpty);
      expect(sources.servers, isEmpty);
      expect(sources.services, isEmpty);
    });
  });

  group('adaptServerModels', () {
    test('reads the names of the models of a server', () {
      expect(
        adaptServerModels({
          'models': ['gemma4', 7, 'qwen'],
        }),
        equals(const IListConst(['gemma4', 'qwen'])),
      );
    });

    test('throws the error of the server when it sends no list', () {
      expect(
        () => adaptServerModels({'error': 'The server answered 404.'}),
        throwsA(
          isA<ServerModelsException>().having(
            (exception) => exception.message,
            'message',
            'The server answered 404.',
          ),
        ),
      );
    });
  });
}
