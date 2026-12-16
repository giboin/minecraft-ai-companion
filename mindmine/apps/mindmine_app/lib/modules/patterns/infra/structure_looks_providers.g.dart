// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'structure_looks_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(structureLooks)
final structureLooksProvider = StructureLooksFamily._();

final class StructureLooksProvider
    extends
        $FunctionalProvider<
          AsyncValue<StructureLooks?>,
          StructureLooks?,
          FutureOr<StructureLooks?>
        >
    with $FutureModifier<StructureLooks?>, $FutureProvider<StructureLooks?> {
  StructureLooksProvider._({
    required StructureLooksFamily super.from,
    required ({String? agentName, StructureLayout layout}) super.argument,
  }) : super(
         retry: null,
         name: r'structureLooksProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$structureLooksHash();

  @override
  String toString() {
    return r'structureLooksProvider'
        ''
        '$argument';
  }

  @$internal
  @override
  $FutureProviderElement<StructureLooks?> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<StructureLooks?> create(Ref ref) {
    final argument =
        this.argument as ({String? agentName, StructureLayout layout});
    return structureLooks(
      ref,
      agentName: argument.agentName,
      layout: argument.layout,
    );
  }

  @override
  bool operator ==(Object other) {
    return other is StructureLooksProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$structureLooksHash() => r'08bd81553f40c028e56ef876ba02b82d9bed830c';

final class StructureLooksFamily extends $Family
    with
        $FunctionalFamilyOverride<
          FutureOr<StructureLooks?>,
          ({String? agentName, StructureLayout layout})
        > {
  StructureLooksFamily._()
    : super(
        retry: null,
        name: r'structureLooksProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  StructureLooksProvider call({
    required String? agentName,
    required StructureLayout layout,
  }) => StructureLooksProvider._(
    argument: (agentName: agentName, layout: layout),
    from: this,
  );

  @override
  String toString() => r'structureLooksProvider';
}

@ProviderFor(blockTexture)
final blockTextureProvider = BlockTextureFamily._();

final class BlockTextureProvider
    extends
        $FunctionalProvider<
          AsyncValue<ui.Image?>,
          ui.Image?,
          FutureOr<ui.Image?>
        >
    with $FutureModifier<ui.Image?>, $FutureProvider<ui.Image?> {
  BlockTextureProvider._({
    required BlockTextureFamily super.from,
    required ({String? agentName, String texture}) super.argument,
  }) : super(
         retry: _noRetry,
         name: r'blockTextureProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$blockTextureHash();

  @override
  String toString() {
    return r'blockTextureProvider'
        ''
        '$argument';
  }

  @$internal
  @override
  $FutureProviderElement<ui.Image?> $createElement($ProviderPointer pointer) =>
      $FutureProviderElement(pointer);

  @override
  FutureOr<ui.Image?> create(Ref ref) {
    final argument = this.argument as ({String? agentName, String texture});
    return blockTexture(
      ref,
      agentName: argument.agentName,
      texture: argument.texture,
    );
  }

  @override
  bool operator ==(Object other) {
    return other is BlockTextureProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$blockTextureHash() => r'b33c454c95b2c8aa4b776f97113f2513815f13a3';

final class BlockTextureFamily extends $Family
    with
        $FunctionalFamilyOverride<
          FutureOr<ui.Image?>,
          ({String? agentName, String texture})
        > {
  BlockTextureFamily._()
    : super(
        retry: _noRetry,
        name: r'blockTextureProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  BlockTextureProvider call({
    required String? agentName,
    required String texture,
  }) => BlockTextureProvider._(
    argument: (agentName: agentName, texture: texture),
    from: this,
  );

  @override
  String toString() => r'blockTextureProvider';
}

@ProviderFor(textureAtlas)
final textureAtlasProvider = TextureAtlasFamily._();

final class TextureAtlasProvider
    extends
        $FunctionalProvider<
          AsyncValue<TextureAtlas>,
          TextureAtlas,
          FutureOr<TextureAtlas>
        >
    with $FutureModifier<TextureAtlas>, $FutureProvider<TextureAtlas> {
  TextureAtlasProvider._({
    required TextureAtlasFamily super.from,
    required ({String? agentName, ISet<String> textures}) super.argument,
  }) : super(
         retry: null,
         name: r'textureAtlasProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$textureAtlasHash();

  @override
  String toString() {
    return r'textureAtlasProvider'
        ''
        '$argument';
  }

  @$internal
  @override
  $FutureProviderElement<TextureAtlas> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<TextureAtlas> create(Ref ref) {
    final argument =
        this.argument as ({String? agentName, ISet<String> textures});
    return textureAtlas(
      ref,
      agentName: argument.agentName,
      textures: argument.textures,
    );
  }

  @override
  bool operator ==(Object other) {
    return other is TextureAtlasProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$textureAtlasHash() => r'80904a69454b85e52e09a14c1357fc7fdb3ef360';

final class TextureAtlasFamily extends $Family
    with
        $FunctionalFamilyOverride<
          FutureOr<TextureAtlas>,
          ({String? agentName, ISet<String> textures})
        > {
  TextureAtlasFamily._()
    : super(
        retry: null,
        name: r'textureAtlasProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  TextureAtlasProvider call({
    required String? agentName,
    required ISet<String> textures,
  }) => TextureAtlasProvider._(
    argument: (agentName: agentName, textures: textures),
    from: this,
  );

  @override
  String toString() => r'textureAtlasProvider';
}
