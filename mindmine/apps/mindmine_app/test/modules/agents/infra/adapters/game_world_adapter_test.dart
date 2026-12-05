import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';
import 'package:mindmine/modules/agents/infra/adapters/game_world_adapter.dart';

void main() {
  group('adaptGameWorlds', () {
    test('reads each world of the answer', () {
      expect(
        adaptGameWorlds(const {
          'worlds': [
            {
              'host': '127.0.0.1',
              'port': 55916,
              'name': 'liandrox - New World',
              'version': '1.21.8',
            },
            {'host': '127.0.0.1', 'port': 55917, 'name': 'Modded'},
          ],
        }),
        equals(
          const IListConst([
            GameWorld(
              host: '127.0.0.1',
              port: 55916,
              name: 'liandrox - New World',
              version: '1.21.8',
            ),
            GameWorld(
              host: '127.0.0.1',
              port: 55917,
              name: 'Modded',
              version: null,
            ),
          ]),
        ),
      );
    });

    test('leaves out a world with no port', () {
      expect(
        adaptGameWorlds(const {
          'worlds': [
            {'host': '127.0.0.1', 'name': 'New World'},
          ],
        }),
        isEmpty,
      );
    });

    test('gives no world for an answer that is not a list of worlds', () {
      expect(adaptGameWorlds(null), isEmpty);
    });
  });
}
