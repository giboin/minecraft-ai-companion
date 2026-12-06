import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/usecases/parse_world_port.dart';

void main() {
  group('parseWorldPort', () {
    test('reads a port of the range', () {
      expect(parseWorldPort('1'), equals(1));
      expect(parseWorldPort(' 25565 '), equals(25565));
      expect(parseWorldPort('65535'), equals(65535));
    });

    test('refuses a text that is no port', () {
      expect(parseWorldPort(''), isNull);
      expect(parseWorldPort('0'), isNull);
      expect(parseWorldPort('65536'), isNull);
      expect(parseWorldPort('-1'), isNull);
      expect(parseWorldPort('port'), isNull);
    });
  });
}
