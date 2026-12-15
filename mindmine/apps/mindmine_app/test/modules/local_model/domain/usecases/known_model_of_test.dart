import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/known_model_of.dart';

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
  group('knownModelOf', () {
    test('finds the model of the file, case ignored', () {
      expect(knownModelOf([_andy].lock, 'Andy-4.2.Q4_K_M'), equals(_andy));
    });

    test('finds nothing for another file of the same family', () {
      expect(knownModelOf([_andy].lock, 'andy-4.2-micro.q8_0'), isNull);
      expect(knownModelOf([_andy].lock, 'andy-4.2.q8_0'), isNull);
      expect(knownModelOf(const IListConst([]), 'andy-4.2.q4_k_m'), isNull);
    });
  });
}
