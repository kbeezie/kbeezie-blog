---
title: "Wordpress Automatic Update with SSH"
date: "2009-11-22 02:37:44"
summary: "If you're like me, you don't even want the insecure FTP protocol running on your server, but by default wordpress doesn't even give you the option of using SSH to automatically upgrade your plugins, or wordpress itself. This article shows how you can add a few extra lines to wp-config.php to enable automatic updates with wordpress."
category: ""
tags: [archived]
archived:
  originalDate: "November 2009"
  note: "Modern WordPress installations configured with correct file ownership under PHP-FPM can use the built-in direct filesystem method (`define('FS_METHOD', 'direct')`) without needing the SSH2 approach described below. Setting up SSH2 credentials adds unnecessary complexity for most users. Additionally, [WP-CLI](https://wp-cli.org) now provides a robust command-line alternative for updates, plugin management, and core upgrades. Content is preserved for historical reference only."
---

If you're like me, you don't even want the insecure FTP protocol running on your server, but by default wordpress doesn't even give you the option of using SSH to automatically upgrade your plugins, or wordpress itself.

I'm using a barebone CentOS server for this site, running on the Nginx webserver. I do not have a FTP server installed, and would very much prefer not to have one. Right now the only way to get into the server is via SSH. Below is a working configuration added to the wp-config.php file.

```php
define('FS_METHOD', 'direct'); // 'ssh' is also an option, but did not work for my setup
define('FTP_BASE', '/opt/local/nginx/html/domain.com/');
define('FTP_CONTENT_DIR', '/opt/local/nginx/html/domain.com/wp-content/');
define('FTP_PLUGIN_DIR ', '/opt/local/nginx/html/domain.com/wp-content/plugins/');
define('FTP_PUBKEY', '/home/username/.ssh/id_rsa.pub');
define('FTP_PRIKEY', '/home/username/.ssh/id_rsa');
define('FTP_USER', 'username');
define('FTP_HOST', 'your-domain.com:22');
```

You can generate a public/private key by executing the following:

```bash
$ ssh-keygen
```

It will ask you where you wish to save the key (the default path usually /home/username/.ssh/id_rsa should be fine), followed by a passphrase which you can just leave blank for this purpose, then the location of the public key which is fine at its default location (usually /home/username/.ssh/id_rsa.pub)

You'll also want to create an authorized key file by copying the public key into authorized_keys. We also need to make sure to set the proper permissions.

```bash
$ cd ~/.ssh
$ cp id_rsa.pub authorized_keys
$ cd ~/
$ chmod 755 .ssh
$ chmod 644 .ssh/*
```

By using the key pair shown in the configuration above you only have to supply the SSH username, otherwise if you don't want to use key pairs, you can instead provide your SSH password with the following line:

```php
define('FTP_PASS', 'password');
```

Make sure that the folders where updates (such as plugins) will need to be performed are writable by wordpress. From there when you click "upgrade automatically" it should just simply happen.
