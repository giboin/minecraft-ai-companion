import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/usecases/known_model_of.dart';

const _andy = KnownModel(
  name: 'andy-4.2',
  isRecommended: true,
  isSmarter: false,
  isSlower: false,
  memoryGigabytes: 16,
);

void main() {
  group('knownModelOf', () {
    test('finds the model that starts the file name, case ignored', () {
      expect(
        knownModelOf(const IListConst([_andy]), 'Andy-4.2.Q4_K_M'),
        equals(_andy),
      );
    });

    test('finds nothing for a file of another model', () {
      expect(knownModelOf(const IListConst([_andy]), 'gemma-4'), isNull);
      expect(knownModelOf(const IListConst([]), 'andy-4.2'), isNull);
    });
  });
}
