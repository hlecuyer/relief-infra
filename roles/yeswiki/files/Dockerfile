# Image PHP/Apache pour YesWiki RELIEF. Généré par Ansible.
#
# Aucune image officielle YesWiki n'existe (vérifié le 06/11/2026) : cette image
# ne contient que PHP et les extensions attendues, le code du site est monté en
# volume. Mettre à jour YesWiki = remplacer le contenu du volume, pas l'image.
FROM docker.io/library/php:8.3-apache

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libpng-dev libjpeg62-turbo-dev libfreetype6-dev \
        libzip-dev libicu-dev libonig-dev libxml2-dev \
        unzip curl \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j"$(nproc)" gd mysqli pdo_mysql mbstring zip intl exif opcache \
    && rm -rf /var/lib/apt/lists/*

# YesWiki écrit ses URL et utilise .htaccess : AllowOverride obligatoire.
RUN a2enmod rewrite headers \
    && printf '<Directory /var/www/html>\n  AllowOverride All\n  Require all granted\n</Directory>\n' \
        > /etc/apache2/conf-available/yeswiki.conf \
    && a2enconf yeswiki

# YesWiki importe des images et des sauvegardes : les limites par défaut de PHP
# (2 Mo) bloquent l'import du contenu existant.
RUN printf 'upload_max_filesize = 64M\npost_max_size = 64M\nmemory_limit = 256M\nmax_execution_time = 120\n' \
        > /usr/local/etc/php/conf.d/relief.ini

WORKDIR /var/www/html
