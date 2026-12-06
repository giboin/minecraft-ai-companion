import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/bots_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/infra/adapters/bots_model_adapter.dart';

const _serverChoice = ServerModelChoice(
  address: 'http://localhost:11434/v1',
  modelName: 'gemma4',
);
const _serviceChoice = ServiceModelChoice(api: 'openai', modelName: '');

void main() {
  group('adaptBotsModel', () {
    test('reads a server, a service and the saved key', () {
      expect(
        adaptBotsModel({
          'choice': {
            'source': 'server',
            'model': 'gemma4',
            'url': 'http://localhost:11434/v1',
          },
          'has_key': false,
        }),
        equals(const BotsModel(choice: _serverChoice, hasKey: false)),
      );
      expect(
        adaptBotsModel({
          'choice': {'source': 'service', 'model': '', 'api': 'openai'},
          'has_key': true,
        }),
        equals(const BotsModel(choice: _serviceChoice, hasKey: true)),
      );
    });

    test('reads a missing or broken choice as the default app model', () {
      const defaultModel = BotsModel(
        choice: AppModelChoice(modelName: 'andy-4.2'),
        hasKey: false,
      );

      expect(adaptBotsModel(null), equals(defaultModel));
      expect(
        adaptBotsModel({
          'choice': {'source': 'server'},
        }),
        equals(defaultModel),
      );
    });
  });

  group('modelChoiceToJson', () {
    test('writes each source as the bot reads it', () {
      expect(
        modelChoiceToJson(const AppModelChoice(modelName: 'andy')),
        equals({'source': 'app', 'model': 'andy'}),
      );
      expect(
        modelChoiceToJson(_serverChoice),
        equals({
          'source': 'server',
          'model': 'gemma4',
          'url': 'http://localhost:11434/v1',
        }),
      );
      expect(
        modelChoiceToJson(_serviceChoice),
        equals({'source': 'service', 'model': '', 'api': 'openai'}),
      );
    });
  });
}
