import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/game_world.dart';

const worldHostKey = 'host';
const worldPortKey = 'port';

IList<GameWorld> adaptGameWorlds(Object? response) {
  return switch (response) {
    {'worlds': final List<Object?> worlds} =>
      worlds.map(_adaptGameWorld).nonNulls.toIList(),
    _ => const IList.empty(),
  };
}

GameWorld? _adaptGameWorld(Object? json) {
  return switch (json) {
    {
      worldHostKey: final String host,
      worldPortKey: final int port,
      'name': final String name,
    } =>
      GameWorld(
        host: host,
        port: port,
        name: name,
        version: switch (json['version']) {
          final String version => version,
          _ => null,
        },
      ),
    _ => null,
  };
}
