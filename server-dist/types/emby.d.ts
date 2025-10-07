export interface EmbyItem {
    Id: string;
    Name: string;
    ServerId: string;
    Type: 'Movie' | 'Series' | 'Episode' | 'Audio' | 'MusicAlbum' | 'BoxSet' | 'Folder' | 'Season' | 'Video';
    Path?: string;
    ParentId?: string;
    Overview?: string;
    DateCreated: string;
    PremiereDate?: string;
    ProductionYear?: number;
    CommunityRating?: number;
    OfficialRating?: string;
    Genres?: string[];
    Studios?: {
        Name: string;
        Id: string;
    }[];
    People?: EmbyPerson[];
    ImageTags?: {
        Primary?: string;
        Banner?: string;
        Backdrop?: string;
        Logo?: string;
        Thumb?: string;
    };
    BackdropImageTags?: string[];
    MediaSources?: EmbyMediaSource[];
    UserData?: EmbyUserData;
    SeriesId?: string;
    SeriesName?: string;
    SeasonId?: string;
    SeasonName?: string;
    IndexNumber?: number;
    ParentIndexNumber?: number;
    RunTimeTicks?: number;
    IsFolder?: boolean;
}
export interface EmbyMediaSource {
    Id: string;
    Path: string;
    Container: string;
    Protocol: string;
    MediaStreams: EmbyMediaStream[];
    Bitrate?: number;
    Size?: number;
    Name?: string;
    IsRemote: boolean;
    SupportsTranscoding: boolean;
    SupportsDirectPlay: boolean;
    SupportsDirectStream: boolean;
}
export interface EmbyMediaStream {
    Codec: string;
    Type: 'Video' | 'Audio' | 'Subtitle';
    Language?: string;
    DisplayTitle?: string;
    Index: number;
    IsDefault: boolean;
    IsForced: boolean;
    Height?: number;
    Width?: number;
    BitRate?: number;
    Channels?: number;
    SampleRate?: number;
}
export interface EmbyPerson {
    Name: string;
    Id: string;
    Role?: string;
    Type: string;
    PrimaryImageTag?: string;
}
export interface EmbyUserData {
    PlaybackPositionTicks: number;
    PlayCount: number;
    IsFavorite: boolean;
    Played: boolean;
    Key: string;
}
export interface EmbyLibrary {
    Name: string;
    ServerId: string;
    Id: string;
    Etag?: string;
    DateCreated: string;
    CanDelete: boolean;
    CanDownload: boolean;
    PrimaryImageAspectRatio?: number;
    CollectionType?: string;
    ImageTags?: {
        Primary?: string;
    };
}
export interface EmbyUser {
    Name: string;
    ServerId: string;
    Id: string;
    HasPassword: boolean;
    HasConfiguredPassword: boolean;
    HasConfiguredEasyPassword: boolean;
    EnableAutoLogin?: boolean;
    LastLoginDate?: string;
    LastActivityDate?: string;
    Configuration?: {
        PlayDefaultAudioTrack: boolean;
        SubtitleLanguagePreference: string;
        DisplayMissingEpisodes: boolean;
        GroupedFolders: string[];
        SubtitleMode: string;
        DisplayCollectionsView: boolean;
        EnableLocalPassword: boolean;
        OrderedViews: string[];
        LatestItemsExcludes: string[];
        MyMediaExcludes: string[];
        HidePlayedInLatest: boolean;
        RememberAudioSelections: boolean;
        RememberSubtitleSelections: boolean;
        EnableNextEpisodeAutoPlay: boolean;
    };
    Policy?: {
        IsAdministrator: boolean;
        IsHidden: boolean;
        IsDisabled: boolean;
        BlockedTags: string[];
        EnableUserPreferenceAccess: boolean;
        AccessSchedules: any[];
        BlockUnratedItems: string[];
        EnableRemoteControlOfOtherUsers: boolean;
        EnableSharedDeviceControl: boolean;
        EnableRemoteAccess: boolean;
        EnableLiveTvManagement: boolean;
        EnableLiveTvAccess: boolean;
        EnableMediaPlayback: boolean;
        EnableAudioPlaybackTranscoding: boolean;
        EnableVideoPlaybackTranscoding: boolean;
        EnablePlaybackRemuxing: boolean;
        ForceRemoteSourceTranscoding: boolean;
        EnableContentDeletion: boolean;
        EnableContentDeletionFromFolders: string[];
        EnableContentDownloading: boolean;
        EnableSyncTranscoding: boolean;
        EnableMediaConversion: boolean;
        EnabledDevices: string[];
        EnableAllDevices: boolean;
        EnabledChannels: string[];
        EnableAllChannels: boolean;
        EnabledFolders: string[];
        EnableAllFolders: boolean;
        InvalidLoginAttemptCount: number;
        LoginAttemptsBeforeLockout: number;
        MaxActiveSessions: number;
        EnablePublicSharing: boolean;
        BlockedMediaFolders: string[];
        BlockedChannels: string[];
        RemoteClientBitrateLimit: number;
        AuthenticationProviderId: string;
        PasswordResetProviderId: string;
        SyncPlayAccess: string;
    };
}
export interface EmbySystemInfo {
    SystemUpdateLevel: string;
    OperatingSystemDisplayName: string;
    PackageName: string;
    HasPendingRestart: boolean;
    IsShuttingDown: boolean;
    SupportsLibraryMonitor: boolean;
    WebSocketPortNumber: number;
    CompletedInstallations: any[];
    CanSelfRestart: boolean;
    CanLaunchWebBrowser: boolean;
    ProgramDataPath: string;
    WebPath: string;
    ItemsByNamePath: string;
    CachePath: string;
    LogPath: string;
    InternalMetadataPath: string;
    TranscodingTempPath: string;
    HttpServerPortNumber: number;
    SupportsHttps: boolean;
    HttpsPortNumber: number;
    HasUpdateAvailable: boolean;
    SupportsAutoRunAtStartup: boolean;
    HardwareAccelerationRequiresPremiere: boolean;
    LocalAddress: string;
    WanAddress: string;
    ServerName: string;
    Version: string;
    Id: string;
}
//# sourceMappingURL=emby.d.ts.map