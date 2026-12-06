import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/service_of.dart';

const _openAi = ModelService(api: 'openai', name: 'OpenAI', modelHint: 'gpt-…');

void main() {
  group('serviceOf', () {
    test('finds the service of an api', () {
      expect(serviceOf(const IListConst([_openAi]), 'openai'), equals(_openAi));
    });

    test('finds nothing for an unknown or a missing api', () {
      expect(serviceOf(const IListConst([_openAi]), 'xai'), isNull);
      expect(serviceOf(const IListConst([_openAi]), null), isNull);
    });
  });
}
