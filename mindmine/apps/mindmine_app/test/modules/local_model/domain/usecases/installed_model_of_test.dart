import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/installed_model_of.dart';

final _andy = KnownModel(
  name: 'andy-4.2',
  label: 'Andy 4.2',
  isRecommended: true,
  isSmarter: false,
  isSlower: false,
  memoryGigabytes: 16,
  file: KnownModelFile(
    uri: Uri.parse('https://huggingface.co/andy-4.2.q4_k_m.gguf'),
    fileName: 'andy-4.2.q4_k_m.gguf',
    modelName: 'andy-4.2.q4_k_m',
    bytes: 5627044160,
  ),
);

void main() {
  group('installedModelOf', () {
    test('finds the file of the known model among the models', () {
      const andy = LocalModel(
        name: 'andy-4.2.q4_k_m',
        path: '/models/andy-4.2.q4_k_m.gguf',
      );
      const micro = LocalModel(
        name: 'andy-4.2-micro.q8_0',
        path: '/models/andy-4.2-micro.q8_0.gguf',
      );

      expect(installedModelOf([micro, andy].lock, _andy), equals(andy));
      expect(installedModelOf([micro].lock, _andy), isNull);
    });
  });
}
