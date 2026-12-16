import 'dart:async';
import 'dart:ui' as ui;

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_looks_adapter.dart';
import 'package:mindmine/modules/patterns/infra/image_pixels.dart';
import 'package:mindmine/modules/patterns/infra/texture_atlas.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'structure_looks_providers.g.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The route reads the version of the bot it names: an unknown one is the
// oldest.
const _anyAgent = '_';

// ignore: mindmine_lints/avoid_comments, a workaround
// A texture that does not load fails again at each retry: its faces stay
// white.
Duration? _noRetry(int _, Object _) => null;

@riverpod
Future<StructureLooks?> structureLooks(
  Ref ref, {
  required String? agentName,
  required StructureLayout layout,
}) async => adaptStructureLooks(
  await ref
      .watch(mindServerServiceProvider)
      .request(
        'structure-looks',
        [agentName, layout.cells.map(structureCellJson).toList()].lock,
      ),
);

@Riverpod(retry: _noRetry)
Future<ui.Image?> blockTexture(
  Ref ref, {
  required String? agentName,
  required String texture,
}) async {
  final address = ref
      .watch(mindServerServiceProvider)
      .resolve('/assets/texture/${agentName ?? _anyAgent}/$texture.png');
  try {
    final image = await firstFrame(NetworkImage('$address'));
    ref.onDispose(image.dispose);

    return image;
  } on Exception {
    return null;
  }
}

@riverpod
Future<TextureAtlas> textureAtlas(
  Ref ref, {
  required String? agentName,
  required ISet<String> textures,
}) async {
  final images = await Future.wait(
    textures.map(
      (texture) => ref.watch(
        blockTextureProvider(agentName: agentName, texture: texture).future,
      ),
    ),
  );
  final atlas = await buildAtlas(IMap.fromIterables(textures, images));
  ref.onDispose(atlas.image.dispose);

  return atlas;
}
