-- Renumber Beirut (B-) squares so 01 is the top-left square,
-- counting left to right, then row by row downward. Saida and Tripoli keep theirs.
-- Sweeps take squares in code order, so they now start at the top of the map.
-- Safe to run more than once: on an already-renumbered database nothing changes.

drop table if exists square_renumber;
create temporary table square_renumber on commit drop as
select code as old_code,
       left(code, 2) || lpad(row_number() over (partition by city order by max_lat desc, min_lng asc)::text, 2, '0') as new_code
from base_squares
where city = 'Beirut';

delete from square_renumber where old_code = new_code;

-- Two steps through a temporary prefix so swapped codes never collide.
update base_squares b set code = 'tmp:' || r.new_code from square_renumber r where b.code = r.old_code;
update base_squares set code = substr(code, 5) where code like 'tmp:%';

-- Squares already copied into sweep checklists (including split children like B-07.2).
update sweep_squares s
set code = 'tmp:' || r.new_code || substr(s.code, length(r.old_code) + 1)
from square_renumber r
where s.code = r.old_code or s.code like r.old_code || '.%';
update sweep_squares set code = substr(code, 5) where code like 'tmp:%';
