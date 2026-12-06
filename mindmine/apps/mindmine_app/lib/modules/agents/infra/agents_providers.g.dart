// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'agents_providers.dart';

// **************************************************************************
// RiverpodGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// ignore_for_file: type=lint, type=warning

@ProviderFor(agents)
final agentsProvider = AgentsProvider._();

final class AgentsProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<Agent>>,
          IList<Agent>,
          Stream<IList<Agent>>
        >
    with $FutureModifier<IList<Agent>>, $StreamProvider<IList<Agent>> {
  AgentsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'agentsProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$agentsHash();

  @$internal
  @override
  $StreamProviderElement<IList<Agent>> $createElement(
    $ProviderPointer pointer,
  ) => $StreamProviderElement(pointer);

  @override
  Stream<IList<Agent>> create(Ref ref) {
    return agents(ref);
  }
}

String _$agentsHash() => r'61754b896042009db72234fb506d39fa53b9c5f5';

@ProviderFor(agentStates)
final agentStatesProvider = AgentStatesProvider._();

final class AgentStatesProvider
    extends
        $FunctionalProvider<
          AsyncValue<IMap<String, AgentState>>,
          IMap<String, AgentState>,
          Stream<IMap<String, AgentState>>
        >
    with
        $FutureModifier<IMap<String, AgentState>>,
        $StreamProvider<IMap<String, AgentState>> {
  AgentStatesProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'agentStatesProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$agentStatesHash();

  @$internal
  @override
  $StreamProviderElement<IMap<String, AgentState>> $createElement(
    $ProviderPointer pointer,
  ) => $StreamProviderElement(pointer);

  @override
  Stream<IMap<String, AgentState>> create(Ref ref) {
    return agentStates(ref);
  }
}

String _$agentStatesHash() => r'292864e116014414a1463956c0c9cf68a8b1adad';

@ProviderFor(agentState)
final agentStateProvider = AgentStateFamily._();

final class AgentStateProvider
    extends $FunctionalProvider<AgentState?, AgentState?, AgentState?>
    with $Provider<AgentState?> {
  AgentStateProvider._({
    required AgentStateFamily super.from,
    required String super.argument,
  }) : super(
         retry: null,
         name: r'agentStateProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$agentStateHash();

  @override
  String toString() {
    return r'agentStateProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $ProviderElement<AgentState?> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  AgentState? create(Ref ref) {
    final argument = this.argument as String;
    return agentState(ref, argument);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(AgentState? value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<AgentState?>(value),
    );
  }

  @override
  bool operator ==(Object other) {
    return other is AgentStateProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$agentStateHash() => r'a9ced40c580fe59e50082aadd2fbd00998b6b4d5';

final class AgentStateFamily extends $Family
    with $FunctionalFamilyOverride<AgentState?, String> {
  AgentStateFamily._()
    : super(
        retry: null,
        name: r'agentStateProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  AgentStateProvider call(String agentName) =>
      AgentStateProvider._(argument: agentName, from: this);

  @override
  String toString() => r'agentStateProvider';
}

@ProviderFor(LastMessages)
final lastMessagesProvider = LastMessagesProvider._();

final class LastMessagesProvider
    extends $NotifierProvider<LastMessages, IMap<String, String>> {
  LastMessagesProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'lastMessagesProvider',
        isAutoDispose: false,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$lastMessagesHash();

  @$internal
  @override
  LastMessages create() => LastMessages();

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(IMap<String, String> value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<IMap<String, String>>(value),
    );
  }
}

String _$lastMessagesHash() => r'930e2fd7b27354d8cc2449b9bd99a5809ee05d8f';

abstract class _$LastMessages extends $Notifier<IMap<String, String>> {
  IMap<String, String> build();
  @$mustCallSuper
  @override
  WhenComplete runBuild() {
    final ref = this.ref as $Ref<IMap<String, String>, IMap<String, String>>;
    final element =
        ref.element
            as $ClassProviderElement<
              AnyNotifier<IMap<String, String>, IMap<String, String>>,
              IMap<String, String>,
              Object?,
              Object?
            >;
    return element.handleCreate(ref, build);
  }
}

@ProviderFor(settingSpecs)
final settingSpecsProvider = SettingSpecsProvider._();

final class SettingSpecsProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<SettingSpec>>,
          IList<SettingSpec>,
          FutureOr<IList<SettingSpec>>
        >
    with
        $FutureModifier<IList<SettingSpec>>,
        $FutureProvider<IList<SettingSpec>> {
  SettingSpecsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'settingSpecsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$settingSpecsHash();

  @$internal
  @override
  $FutureProviderElement<IList<SettingSpec>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<SettingSpec>> create(Ref ref) {
    return settingSpecs(ref);
  }
}

String _$settingSpecsHash() => r'9ade1aa75ce05111be59c5cafa39df645ba82829';

@ProviderFor(defaultPersona)
final defaultPersonaProvider = DefaultPersonaProvider._();

final class DefaultPersonaProvider
    extends $FunctionalProvider<AsyncValue<String>, String, FutureOr<String>>
    with $FutureModifier<String>, $FutureProvider<String> {
  DefaultPersonaProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'defaultPersonaProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$defaultPersonaHash();

  @$internal
  @override
  $FutureProviderElement<String> $createElement($ProviderPointer pointer) =>
      $FutureProviderElement(pointer);

  @override
  FutureOr<String> create(Ref ref) {
    return defaultPersona(ref);
  }
}

String _$defaultPersonaHash() => r'4a2a3ce603245c5bb2a1010e2a387489016b2d19';

@ProviderFor(gameWorlds)
final gameWorldsProvider = GameWorldsProvider._();

final class GameWorldsProvider
    extends
        $FunctionalProvider<
          AsyncValue<IList<GameWorld>>,
          IList<GameWorld>,
          FutureOr<IList<GameWorld>>
        >
    with $FutureModifier<IList<GameWorld>>, $FutureProvider<IList<GameWorld>> {
  GameWorldsProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'gameWorldsProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$gameWorldsHash();

  @$internal
  @override
  $FutureProviderElement<IList<GameWorld>> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<IList<GameWorld>> create(Ref ref) {
    return gameWorlds(ref);
  }
}

String _$gameWorldsHash() => r'ec183a4a342932b1bc56d649ec4b92f6073b4c09';

@ProviderFor(agentSettings)
final agentSettingsProvider = AgentSettingsFamily._();

final class AgentSettingsProvider
    extends
        $FunctionalProvider<
          AsyncValue<AgentSettings>,
          AgentSettings,
          FutureOr<AgentSettings>
        >
    with $FutureModifier<AgentSettings>, $FutureProvider<AgentSettings> {
  AgentSettingsProvider._({
    required AgentSettingsFamily super.from,
    required String super.argument,
  }) : super(
         retry: null,
         name: r'agentSettingsProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$agentSettingsHash();

  @override
  String toString() {
    return r'agentSettingsProvider'
        ''
        '($argument)';
  }

  @$internal
  @override
  $FutureProviderElement<AgentSettings> $createElement(
    $ProviderPointer pointer,
  ) => $FutureProviderElement(pointer);

  @override
  FutureOr<AgentSettings> create(Ref ref) {
    final argument = this.argument as String;
    return agentSettings(ref, argument);
  }

  @override
  bool operator ==(Object other) {
    return other is AgentSettingsProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$agentSettingsHash() => r'54e897aefbbb3ea5caaf8d2a96a0688214be21ba';

final class AgentSettingsFamily extends $Family
    with $FunctionalFamilyOverride<FutureOr<AgentSettings>, String> {
  AgentSettingsFamily._()
    : super(
        retry: null,
        name: r'agentSettingsProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  AgentSettingsProvider call(String agentName) =>
      AgentSettingsProvider._(argument: agentName, from: this);

  @override
  String toString() => r'agentSettingsProvider';
}

@ProviderFor(browserOpener)
final browserOpenerProvider = BrowserOpenerProvider._();

final class BrowserOpenerProvider
    extends $FunctionalProvider<BrowserOpener, BrowserOpener, BrowserOpener>
    with $Provider<BrowserOpener> {
  BrowserOpenerProvider._()
    : super(
        from: null,
        argument: null,
        retry: null,
        name: r'browserOpenerProvider',
        isAutoDispose: true,
        dependencies: null,
        $allTransitiveDependencies: null,
      );

  @override
  String debugGetCreateSourceHash() => _$browserOpenerHash();

  @$internal
  @override
  $ProviderElement<BrowserOpener> $createElement($ProviderPointer pointer) =>
      $ProviderElement(pointer);

  @override
  BrowserOpener create(Ref ref) {
    return browserOpener(ref);
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(BrowserOpener value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<BrowserOpener>(value),
    );
  }
}

String _$browserOpenerHash() => r'60787791c76a5e08410f3366d72efe3f79b9bef7';

@ProviderFor(itemIcon)
final itemIconProvider = ItemIconFamily._();

final class ItemIconProvider
    extends
        $FunctionalProvider<
          ImageProvider<Object>,
          ImageProvider<Object>,
          ImageProvider<Object>
        >
    with $Provider<ImageProvider<Object>> {
  ItemIconProvider._({
    required ItemIconFamily super.from,
    required ({String agentName, String itemName}) super.argument,
  }) : super(
         retry: null,
         name: r'itemIconProvider',
         isAutoDispose: true,
         dependencies: null,
         $allTransitiveDependencies: null,
       );

  @override
  String debugGetCreateSourceHash() => _$itemIconHash();

  @override
  String toString() {
    return r'itemIconProvider'
        ''
        '$argument';
  }

  @$internal
  @override
  $ProviderElement<ImageProvider<Object>> $createElement(
    $ProviderPointer pointer,
  ) => $ProviderElement(pointer);

  @override
  ImageProvider<Object> create(Ref ref) {
    final argument = this.argument as ({String agentName, String itemName});
    return itemIcon(
      ref,
      agentName: argument.agentName,
      itemName: argument.itemName,
    );
  }

  /// {@macro riverpod.override_with_value}
  Override overrideWithValue(ImageProvider<Object> value) {
    return $ProviderOverride(
      origin: this,
      providerOverride: $SyncValueProvider<ImageProvider<Object>>(value),
    );
  }

  @override
  bool operator ==(Object other) {
    return other is ItemIconProvider && other.argument == argument;
  }

  @override
  int get hashCode {
    return argument.hashCode;
  }
}

String _$itemIconHash() => r'5b906a93a73354d01098f9b8851cd782faa28551';

final class ItemIconFamily extends $Family
    with
        $FunctionalFamilyOverride<
          ImageProvider<Object>,
          ({String agentName, String itemName})
        > {
  ItemIconFamily._()
    : super(
        retry: null,
        name: r'itemIconProvider',
        dependencies: null,
        $allTransitiveDependencies: null,
        isAutoDispose: true,
      );

  ItemIconProvider call({
    required String agentName,
    required String itemName,
  }) => ItemIconProvider._(
    argument: (agentName: agentName, itemName: itemName),
    from: this,
  );

  @override
  String toString() => r'itemIconProvider';
}
