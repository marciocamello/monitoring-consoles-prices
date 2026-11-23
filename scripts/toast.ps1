param([Parameter(Mandatory = $true)][string] $Payload)

$ErrorActionPreference = 'Stop'
$notification = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Payload)) | ConvertFrom-Json
$link = [uri] $notification.url
if (-not $link.IsAbsoluteUri -or $link.Scheme -ne 'https' -or $link.UserInfo) {
    throw 'Invalid product link.'
}
$title = [Security.SecurityElement]::Escape($notification.title)
$text = [Security.SecurityElement]::Escape($notification.text)
$url = [Security.SecurityElement]::Escape($link.AbsoluteUri)

$xml = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime]::new()
$xml.LoadXml(@"
<toast activationType="protocol" launch="$url">
  <visual><binding template="ToastGeneric">
    <text>$title</text><text>$text</text><text placement="attribution">$($link.Host)</text>
  </binding></visual>
  <actions><action content="Abrir produto" activationType="protocol" arguments="$url"/></actions>
</toast>
"@)
$toast = [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]::new($xml)
$toast.Tag = [string] $notification.tag
$toast.Group = 'PS5MonitorPT'
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
$null = [Windows.UI.Notifications.ToastNotifier, Windows.UI.Notifications, ContentType=WindowsRuntime]
$null = [Windows.UI.Notifications.NotificationSetting, Windows.UI.Notifications, ContentType=WindowsRuntime]
$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
$notifier = $manager::CreateToastNotifier($appId)
if ($null -eq $notifier) { throw 'Windows did not provide a toast notifier.' }
$setting = $notifier.Setting
if ($null -ne $setting -and [string] $setting -ne 'Enabled') { throw "Windows notifications are $setting." }
$notifier.Show($toast)
