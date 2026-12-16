import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

typedef LookPoint = ({double right, double up, double forward});
typedef TexturePoint = ({double across, double down});

enum LookSide { forward, back, left, right, up, down }

class LookFace with EquatableMixin {
  const LookFace({
    required this.corners,
    required this.texturePoints,
    required this.texture,
    required this.tint,
    required this.hiddenBy,
  });

  final IList<LookPoint> corners;
  final IList<TexturePoint> texturePoints;
  final String texture;
  final int? tint;
  final LookSide? hiddenBy;

  @override
  List<Object?> get props => [corners, texturePoints, texture, tint, hiddenBy];
}

class BlockLook with EquatableMixin {
  const BlockLook({required this.faces, required this.isFull});

  final IList<LookFace> faces;
  final bool isFull;

  @override
  List<Object?> get props => [faces, isFull];
}

class StructureLooks with EquatableMixin {
  const StructureLooks({required this.looks, required this.cellLooks});

  final IMap<String, BlockLook> looks;
  final IList<String?> cellLooks;

  @override
  List<Object?> get props => [looks, cellLooks];
}
